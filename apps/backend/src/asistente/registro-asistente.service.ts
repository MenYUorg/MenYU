import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { configuracionDelAsistente, type ConfiguracionDelAsistente } from './configuracion'

export interface IntentoDelAsistente {
  restauranteId: string
  /** Solo si la pregunta vino con sesión de mesa: identifica la mesa (y, por la sesión, a quien la abrió). */
  sesionMesaId: string | null
  /** Solo el último mensaje del usuario, no el historial. */
  pregunta: string
  modelo: string
}

export interface ResultadoDelIntento {
  respuesta: string
  tokensEntrada: number | null
  tokensSalida: number | null
  duracionMs: number
}

/** Los límites que se cuentan en `RegistroAsistente`, y cuánto se guarda lo preguntado. */
export type LimitesDelRegistro = Pick<
  ConfiguracionDelAsistente,
  'maxPreguntasSesion' | 'maxPreguntasDia' | 'maxPreguntasDiaPorRestaurante' | 'retencionDias'
>

/** La fila del intento, o lo que lo frenó (sin insertar nada). */
export type InicioDelIntento =
  | { ok: true; id: string }
  | { ok: false; codigo: 'limite_sesion' | 'no_disponible_hoy' | 'no_disponible_momentaneamente' }

/** El inicio del día UTC: el tope diario es presupuestario, no de UX (docs/asistente/specs/asistente.md). */
export function inicioDelDiaUtc(ahora = new Date()): Date {
  return new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), ahora.getUTCDate()))
}

/** El nombre del bloqueo con el que se cuentan y se insertan los intentos, uno a la vez. */
const BLOQUEO_DEL_REGISTRO = 'registro-asistente'
/** Lo que dura como mucho la transacción (son un par de consultas): después, Prisma la cancela. */
const TIMEOUT_DE_LA_TRANSACCION_MS = 5_000
const ESPERA_POR_UNA_CONEXION_MS = 3_000
/**
 * Cuánto espera un intento su turno del bloqueo antes de rendirse. Mientras espera tiene una conexión del pool ocupada: sin un
 * tope, una transacción lenta dejaba a todos los que esperaban (y a las demás rutas de la API) sin conexiones. `timeout` no
 * corta la espera del bloqueo y `maxWait` no se aplica con el adaptador de `pg`: el tope tiene que venir de Postgres.
 */
const ESPERA_DEL_TURNO_MS = 2_000
/** La limpieza de lo vencido corre a lo sumo una vez por hora y por proceso. */
const ESPERA_ENTRE_LIMPIEZAS_MS = 60 * 60 * 1000
const UN_DIA_MS = 24 * 60 * 60 * 1000

/**
 * Una fila de `RegistroAsistente` por pregunta: el log de evaluación y la fuente de los límites por sesión, por restaurante
 * y diario, que así sobreviven a un reinicio. No guarda la IP ni el historial, pero sí lo preguntado y la sesión de mesa:
 * por la sesión se llega a quien la abrió, así que se borra a los `ASISTENTE_RETENCION_DIAS` días (B-94).
 */
/**
 * Lo que dice Prisma cuando una transacción no consiguió su turno: un choque (P2034), una transacción que no terminó a
 * tiempo (P2028) o el `lock_timeout` del bloqueo vencido (una consulta cruda fallida, P2010, con el código 55P03 de
 * Postgres en `meta`).
 */
function esperaAgotada(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code === 'P2034' || error.code === 'P2028') return true
  return error.code === 'P2010' && (error.meta as { code?: unknown } | undefined)?.code === '55P03'
}

@Injectable()
export class RegistroAsistenteService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RegistroAsistenteService.name)
  private ultimaLimpieza = 0
  private temporizador: NodeJS.Timeout | null = null

  constructor(private readonly prisma: PrismaService) {}

  /**
   * La política de privacidad dice que lo preguntado se borra a los `ASISTENTE_RETENCION_DIAS` días: la limpieza corre al
   * arrancar y cada hora, aunque nadie le pregunte nada al asistente (además de la que dispara cada pregunta).
   */
  onModuleInit(): void {
    this.limpiar(configuracionDelAsistente().retencionDias)
    this.temporizador = setInterval(() => this.limpiar(configuracionDelAsistente().retencionDias), ESPERA_ENTRE_LIMPIEZAS_MS)
    this.temporizador.unref()
  }

  onModuleDestroy(): void {
    if (this.temporizador) clearInterval(this.temporizador)
    this.temporizador = null
  }

  /**
   * Antes de llamar al modelo: el intento cuenta para los límites aunque el modelo falle a mitad de la respuesta. Primero el
   * límite de la sesión (si vino con una), después el del restaurante y el tope diario entre todos. Los conteos y el insert
   * van en la misma transacción, bajo un bloqueo que deja pasar de a un intento (B-92): una ráfaga no pasa contando todos
   * antes de que se inserte el primero, y las preguntas simultáneas se esperan en lugar de chocar. Si la transacción no
   * consigue su turno, el intento no se registra ni llega al modelo: `no_disponible_momentaneamente`.
   */
  async iniciar(intento: IntentoDelAsistente, limites: LimitesDelRegistro): Promise<InicioDelIntento> {
    let inicio: InicioDelIntento
    try {
      inicio = await this.contarYRegistrar(intento, limites)
    } catch (error) {
      if (esperaAgotada(error)) return { ok: false, codigo: 'no_disponible_momentaneamente' }
      throw error
    }
    if (inicio.ok) this.limpiarSiToca(limites.retencionDias)
    return inicio
  }

  /** Al terminar el stream. Si el modelo falló, no se llama: la fila queda con la respuesta en null. */
  async completar(id: string, resultado: ResultadoDelIntento): Promise<void> {
    await this.prisma.registroAsistente.update({ where: { id }, data: resultado })
  }

  /**
   * El modelo no llegó a responder (un cupo agotado, un error, un tiempo vencido): no se gastó nada, así que el intento no
   * cuenta contra los límites de quien preguntó ni contra los topes (B-108). Si no se puede borrar, queda contado.
   */
  async descartar(id: string): Promise<void> {
    try {
      await this.prisma.registroAsistente.deleteMany({ where: { id } })
    } catch (error) {
      this.logger.warn(`No se pudo devolver el intento ${id}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** Borra las filas de más de `dias` días, con la pregunta y la respuesta (B-94). Devuelve cuántas fueron. */
  async borrarLoVencido(dias: number): Promise<number> {
    const { count } = await this.prisma.registroAsistente.deleteMany({
      where: { createdAt: { lt: new Date(Date.now() - dias * UN_DIA_MS) } },
    })
    return count
  }

  /** Sin esperarla: la persona que pregunta no tiene que pagar la limpieza, y si falla se vuelve a intentar en una hora. */
  private limpiarSiToca(dias: number): void {
    if (Date.now() - this.ultimaLimpieza < ESPERA_ENTRE_LIMPIEZAS_MS) return
    this.limpiar(dias)
  }

  private limpiar(dias: number): void {
    this.ultimaLimpieza = Date.now()
    this.borrarLoVencido(dias).catch((error: unknown) => {
      this.ultimaLimpieza = 0
      this.logger.warn(`No se pudieron borrar las preguntas vencidas: ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  private contarYRegistrar(intento: IntentoDelAsistente, limites: LimitesDelRegistro): Promise<InicioDelIntento> {
    return this.prisma.$transaction(
      async (tx): Promise<InicioDelIntento> => {
        // Un bloqueo de la transacción, que se suelta solo al terminar. Con una transacción serializable, dos preguntas a la
        // vez que contaban y después insertaban chocaban casi siempre, y la mayoría recibía "muchas consultas" sin haber llegado
        // a ningún límite. Quien no consigue su turno en `ESPERA_DEL_TURNO_MS` se rinde (lock_timeout, solo de esta transacción).
        await tx.$executeRaw`SELECT set_config('lock_timeout', ${`${ESPERA_DEL_TURNO_MS}ms`}, true)`
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${BLOQUEO_DEL_REGISTRO}))`

        const desde = inicioDelDiaUtc()
        if (intento.sesionMesaId) {
          const deLaSesion = await tx.registroAsistente.count({ where: { sesionMesaId: intento.sesionMesaId } })
          if (deLaSesion >= limites.maxPreguntasSesion) return { ok: false, codigo: 'limite_sesion' }
        }
        // El del restaurante antes que el global: uno solo que llega a su tope no deja sin asistente a los demás (B-91).
        const delRestaurante = await tx.registroAsistente.count({
          where: { restauranteId: intento.restauranteId, createdAt: { gte: desde } },
        })
        if (delRestaurante >= limites.maxPreguntasDiaPorRestaurante) return { ok: false, codigo: 'no_disponible_hoy' }
        const delDia = await tx.registroAsistente.count({ where: { createdAt: { gte: desde } } })
        if (delDia >= limites.maxPreguntasDia) return { ok: false, codigo: 'no_disponible_hoy' }

        const { id } = await tx.registroAsistente.create({ data: intento, select: { id: true } })
        return { ok: true, id }
      },
      { timeout: TIMEOUT_DE_LA_TRANSACCION_MS, maxWait: ESPERA_POR_UNA_CONEXION_MS },
    )
  }
}
