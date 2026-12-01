import { Injectable } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import type { UIMessageChunk } from 'ai'
import { SessionJwtPayload, verificarSesionDeMesa } from '../auth/guards/session-auth.guard'
import { restauranteDisponible, SELECT_DISPONIBILIDAD } from '../common/restaurante-disponible'
import { PrismaService } from '../prisma/prisma.service'
import { ConfiguracionDelAsistente, configuracionDelAsistente } from './configuracion'
import { ContextoService } from './contexto.service'
import { errorDelAsistente } from './errores'
import { LimitePorIpService } from './limite-por-ip.service'
import { MensajeDelChat, ProveedorService } from './proveedor.service'
import { RegistroAsistenteService } from './registro-asistente.service'
import { primeros, ultimos } from './texto'

/** Las respuestas del asistente que vuelven en el historial: una de 500 tokens ronda los 2.500 caracteres. */
const MAX_CARACTERES_RESPUESTA_EN_HISTORIAL = 4000
/** Todo el historial junto: unas cuatro vueltas de preguntas y respuestas (B-97). Lo que sobra son los turnos más viejos. */
const MAX_CARACTERES_DEL_HISTORIAL = 12_000

/**
 * El historial que va al modelo: los últimos N mensajes (el backend trunca, no rechaza), cada uno con un tope de largo y
 * sin los vacíos. Arranca en un mensaje del usuario y une los seguidos del mismo rol (una pregunta que se quedó sin
 * respuesta porque falló deja dos seguidos), porque hay proveedores que piden que los roles alternen. Lo unido no pasa del
 * tope de un mensaje (se queda con lo último) y todo junto no pasa de `MAX_CARACTERES_DEL_HISTORIAL`: el historial lo manda
 * el cliente, y uno inventado no puede inflar lo que se le paga al modelo (B-97).
 */
export function historialParaElModelo(
  mensajes: MensajeDelChat[],
  { maxMensajesHistorial, maxCaracteresPregunta }: ConfiguracionDelAsistente,
): MensajeDelChat[] {
  const recortados = mensajes
    .slice(-maxMensajesHistorial)
    .map((m) => ({
      rol: m.rol,
      contenido: primeros(m.contenido.trim(), m.rol === 'usuario' ? maxCaracteresPregunta : MAX_CARACTERES_RESPUESTA_EN_HISTORIAL),
    }))
    .filter((m) => m.contenido !== '')
  const tope = (rol: MensajeDelChat['rol']) => (rol === 'usuario' ? maxCaracteresPregunta : MAX_CARACTERES_RESPUESTA_EN_HISTORIAL)
  const desdeElUsuario = recortados.slice(Math.max(0, recortados.findIndex((m) => m.rol === 'usuario')))
  const historial = desdeElUsuario.reduce<MensajeDelChat[]>((acumulado, mensaje) => {
    const anterior = acumulado[acumulado.length - 1] as MensajeDelChat | undefined
    if (anterior?.rol === mensaje.rol) anterior.contenido = ultimos(`${anterior.contenido}\n\n${mensaje.contenido}`, tope(mensaje.rol))
    else acumulado.push(mensaje)
    return acumulado
  }, [])
  const largo = () => historial.reduce((suma, m) => suma + m.contenido.length, 0)
  // La pregunta (el último) se queda siempre; antes se van los turnos más viejos, y el historial sigue arrancando por el usuario.
  while (historial.length > 1 && (largo() > MAX_CARACTERES_DEL_HISTORIAL || historial[0].rol !== 'usuario')) historial.shift()
  return historial
}

/**
 * `POST /asistente/:restauranteId/mensajes` (docs/asistente/specs/asistente.md, Fases 4 y 5): valida el pedido en el
 * orden de la spec, aplica los límites de uso, registra el intento y arranca la respuesta del modelo. Lo que falla antes
 * del stream responde su status con `{ codigo, mensaje }`.
 */
@Injectable()
export class AsistenteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly contexto: ContextoService,
    private readonly proveedor: ProveedorService,
    private readonly registro: RegistroAsistenteService,
    private readonly limitePorIp: LimitePorIpService,
  ) {}

  async responder(
    restauranteId: string,
    mensajes: MensajeDelChat[],
    authHeader: string | undefined,
    ip: string | undefined,
  ): Promise<ReadableStream<UIMessageChunk>> {
    await this.exigirAsistenteHabilitado(restauranteId)
    const sesionMesaId = await this.sesionDeMesa(restauranteId, authHeader)
    const configuracion = configuracionDelAsistente()
    const pregunta = this.pregunta(mensajes, configuracion.maxCaracteresPregunta)
    const historial = historialParaElModelo(mensajes, configuracion)

    // Los límites de uso (Fase 5), con el pedido ya validado: los propios primero (429) y después el tope diario (503).
    // Sin token de mesa, el límite por IP; con él, el de la sesión, que se cuenta en el registro junto con el diario.
    if (!sesionMesaId) await this.limitePorIp.exigir(ip, configuracion)
    const inicio = await this.registro.iniciar(
      { restauranteId, sesionMesaId, pregunta, modelo: this.proveedor.nombreDelModelo },
      configuracion,
    )
    if (!inicio.ok) throw errorDelAsistente(inicio.codigo)

    let system: string
    try {
      system = await this.contexto.systemPrompt(restauranteId)
    } catch (error) {
      // Todavía no se llamó al modelo: el intento no cuenta, igual que si el proveedor falla antes de responder.
      await this.registro.descartar(inicio.id)
      throw error
    }
    const arranque = await this.proveedor.responder(system, historial, (resultado) =>
      this.registro.completar(inicio.id, resultado),
    )
    if (!arranque.ok) {
      // No se gastó nada: el intento no cuenta (B-108). Uno que falla a mitad de la respuesta, en cambio, ya se pagó.
      await this.registro.descartar(inicio.id)
      throw errorDelAsistente(arranque.error.codigo, arranque.error.mensaje)
    }
    return arranque.stream
  }

  /** El restaurante existe, está disponible (él y su marca, como la carta) y tiene el asistente prendido. */
  private async exigirAsistenteHabilitado(restauranteId: string): Promise<void> {
    const restaurante = await this.prisma.restaurante.findUnique({
      where: { id: restauranteId },
      select: { ...SELECT_DISPONIBILIDAD, informacionLocal: { select: { asistenteHabilitado: true } } },
    })
    if (!restaurante || !restauranteDisponible(restaurante) || !restaurante.informacionLocal?.asistenteHabilitado) {
      throw errorDelAsistente('asistente_deshabilitado')
    }
  }

  /**
   * El token de la sesión de mesa es opcional: sin él, la pregunta entra "sin sesión" (la carta vista desde Discovery).
   * Si viene, se verifica como en orders, pedidos y waiter-calls, tiene que ser de este restaurante y la mesa tiene que seguir
   * abierta: el token dura 12 horas, y quien ya pagó no puede seguir esquivando el límite por IP con él (B-99).
   */
  private async sesionDeMesa(restauranteId: string, authHeader: string | undefined): Promise<string | null> {
    if (!authHeader) return null
    let sesion: SessionJwtPayload
    try {
      sesion = verificarSesionDeMesa(this.jwt, authHeader)
    } catch {
      throw errorDelAsistente('sesion_invalida')
    }
    if (sesion.restauranteId !== restauranteId) throw errorDelAsistente('sesion_invalida')
    const deLaMesa = await this.prisma.sesionMesa.findUnique({ where: { id: sesion.sesionId }, select: { estado: true } })
    if (deLaMesa?.estado !== 'activa') throw errorDelAsistente('sesion_invalida')
    return sesion.sesionId
  }

  /** La pregunta es el último mensaje, y tiene que ser del usuario. */
  private pregunta(mensajes: MensajeDelChat[], maxCaracteres: number): string {
    const ultimo = mensajes[mensajes.length - 1] as MensajeDelChat | undefined
    const pregunta = ultimo?.rol === 'usuario' ? ultimo.contenido.trim() : ''
    if (!pregunta) throw errorDelAsistente('pregunta_invalida')
    if (pregunta.length > maxCaracteres) {
      throw errorDelAsistente('pregunta_larga', `La pregunta puede tener hasta ${maxCaracteres} caracteres.`)
    }
    return pregunta
  }
}
