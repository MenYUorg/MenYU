import { randomInt } from 'crypto'
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { normalizeIp } from '@nestjs/throttler'
import { Pago, Prisma, SesionMesa } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { MenyuGateway } from '../gateway/menyu.gateway'
import { SessionJwtPayload } from '../auth/guards/session-auth.guard'
import { SALON } from '../auth/roles-del-personal'
import { AccesoService } from '../auth/supabase/acceso.service'
import { CuentaDeClienteService } from '../auth/supabase/cuenta-de-cliente.service'
import { UsuarioAutenticado } from '../auth/supabase/usuario-autenticado'
import { cajaDelCobro } from '../caja/caja-del-cobro'
import { esUnicoViolado, MENSAJE_OPERACION_SIMULTANEA, traducirOperacionSimultanea } from '../caja/conflictos'
import { dondeMesaVisible, visibilidadDeMesas } from '../caja/visibilidad-de-mesas'
import { OpenSessionDto } from './dto/open-session.dto'
import { RegistrarCobroDto } from './dto/registrar-cobro.dto'
import { DivisionService } from '../comensales/division.service'
import { runSerializableTransaction } from '../common/run-serializable-transaction'
import { atribucionDelCobro } from '../common/atribucion-del-cobro'
import { cerrarSesionDeMesa } from '../common/cerrar-sesion-de-mesa'
import { restarMontos, sumarMontos, totalDeItems } from '../common/montos'
import { LimiteIntentos } from '../common/limite-intentos'
import { EDITOR_INCLUDE, editorDe } from '../pedidos/editor-de-la-edicion'
import { restauranteDisponible, SELECT_DISPONIBILIDAD } from '../common/restaurante-disponible'
import {
  ESTADO_PAGO_APROBADO,
  ESTADO_PAGO_PENDIENTE,
  ESTADO_PAGO_CANCELADO,
} from '../common/estado-pago.constant'

// Un pago de Mercado Pago "pendiente" más nuevo que esto puede ser un comensal con el
// checkout abierto: cobrar la mesa lo cancela, así que se pide confirmación al mozo.
// Más viejo que esto se considera abandonado y se cancela sin aviso.
const VENTANA_MP_PENDIENTE_MS = 10 * 60 * 1000

// Límite de intentos fallidos al entrar a una mesa (fuerza bruta). El PIN (4 dígitos) se cuenta por restaurante y el código de
// sesión (3 dígitos) por mesa, los dos además por IP: contando solo por restaurante, cualquiera dejaba a todos afuera con diez
// intentos (B-42). El tope sin IP, más alto, frena a quien prueba desde muchas. El ingreso por QR (un UUID) no cuenta fallos.
// Ver las limitaciones en LimiteIntentos.
const MINUTO_MS = 60_000
export const LIMITE_PIN = { maxFallos: 10, ventanaMs: 10 * MINUTO_MS, bloqueoMs: 15 * MINUTO_MS }
export const LIMITE_PIN_DEL_RESTAURANTE = { ...LIMITE_PIN, maxFallos: 40 }
export const LIMITE_CODIGO_SESION = { maxFallos: 5, ventanaMs: 10 * MINUTO_MS, bloqueoMs: 15 * MINUTO_MS }
export const LIMITE_CODIGO_DE_LA_MESA = { ...LIMITE_CODIGO_SESION, maxFallos: 15 }
// Cada apertura suma un participante a la mesa (B-46). El límite por IP es holgado porque el salón comparte la del wifi. No hay
// tope de personas por mesa: cualquiera con el QR la llenaría y dejaría afuera a los que están sentados.
export const LIMITE_APERTURAS = { maxFallos: 60, ventanaMs: MINUTO_MS, bloqueoMs: MINUTO_MS, motivo: 'Demasiados ingresos seguidos desde esta conexión' }

/**
 * A nombre de quién figura un cobro: el mozo o la cuenta que lo registró. El texto guardado lo escribía quien cobraba (B-47):
 * solo queda para los cobros viejos que no tienen ninguno de los dos.
 */
function quienCobro(pago: { cobradoPorNombre: string | null; mozo?: { nombre: string } | null; usuario?: { nombre: string } | null }): string | null {
  return pago.mozo?.nombre ?? pago.usuario?.nombre ?? pago.cobradoPorNombre
}

function haceMinutos(createdAt: Date, ahora: number): string {
  const min = Math.floor((ahora - createdAt.getTime()) / 60_000)
  if (min < 1) return 'hace menos de 1 minuto'
  return min === 1 ? 'hace 1 minuto' : `hace ${min} minutos`
}

function mensajePagosMpRecientes(pagos: Pick<Pago, 'monto' | 'createdAt'>[], ahora: number): string {
  // Precondición: se llama solo con al menos un pago (registrarCobro lo garantiza).
  const [primero, ...resto] = pagos
  if (!primero) throw new Error('mensajePagosMpRecientes necesita al menos un pago')
  const total = pagos.reduce((acc, p) => acc + Number(p.monto), 0).toFixed(2)
  const masReciente = resto.reduce((a, b) => (b.createdAt > a.createdAt ? b : a), primero)
  if (pagos.length === 1) {
    return `Un comensal inició un pago por MercadoPago de $${total} ${haceMinutos(masReciente.createdAt, ahora)}. Si cobrás la mesa, ese pago se cancela.`
  }
  return `Hay ${pagos.length} pagos por MercadoPago sin terminar por un total de $${total} (el más reciente ${haceMinutos(masReciente.createdAt, ahora)}). Si cobrás la mesa, se cancelan.`
}

export interface OpenStaffSessionResult {
  sesionId: string
  mesaId: string
  restauranteId: string
  codigoSesion: string
  numeroMesa: string
  esNueva: boolean
}

export interface OpenSessionResult {
  sesionId: string
  mesaId: string
  restauranteId: string
  codigoSesion: string
  clienteId: string
  jwt: string
  esAnfitrion: boolean
  numeroMesa: string
  modoSesion: string
}

export interface SessionActivaResult {
  sesionId: string
  creadaEn: string
  cantidadClientes: number
  totalAcumulado: number
  llamadoActivo: { id: string; motivo: string } | null
  pedidos: {
    id: string
    estado: string
    createdAt: string
    items: {
      id: string
      /** La cantidad original del pedido. */
      cantidad: number
      /** La que corrigió el mozo (0 si anuló el plato); `null` si no la tocó. La que se cobra es `cantidadEditada ?? cantidad`. */
      cantidadEditada: number | null
      precioUnitario: number
      itemNombre: string
      modificaciones: { ingredienteNombre: string; tipo: string }[]
    }[]
  }[]
}

@Injectable()
export class SessionsService {
  private readonly logger = new Logger(SessionsService.name)
  private readonly intentosPin = new LimiteIntentos(LIMITE_PIN)
  private readonly intentosPinDelRestaurante = new LimiteIntentos(LIMITE_PIN_DEL_RESTAURANTE)
  private readonly intentosCodigoSesion = new LimiteIntentos(LIMITE_CODIGO_SESION)
  private readonly intentosCodigoDeLaMesa = new LimiteIntentos(LIMITE_CODIGO_DE_LA_MESA)
  private readonly aperturas = new LimiteIntentos(LIMITE_APERTURAS)

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly gateway: MenyuGateway,
    private readonly divisionService: DivisionService,
    private readonly acceso: AccesoService,
    private readonly cuentas: CuentaDeClienteService,
  ) {}

  async openStaff(dto: { mesaId: string }, usuario: UsuarioAutenticado): Promise<OpenStaffSessionResult> {
    const mesa = await this.prisma.mesa.findUnique({
      where: { id: dto.mesaId },
      select: { id: true, numero: true, restauranteId: true, activo: true },
    })
    if (!mesa || !mesa.activo) throw new NotFoundException('Mesa no encontrada')

    await this.acceso.exigirRol(usuario.id, mesa.restauranteId, SALON)

    const sesionActiva = await this.prisma.sesionMesa.findFirst({
      where: { mesaId: mesa.id, estado: 'activa' },
    })

    if (sesionActiva) {
      return {
        sesionId: sesionActiva.id,
        mesaId: mesa.id,
        restauranteId: mesa.restauranteId,
        codigoSesion: sesionActiva.codigoSesion,
        numeroMesa: mesa.numero,
        esNueva: false,
      }
    }

    const codigoSesion = this.generateCodigoSesion()
    try {
      const [sesion] = await this.prisma.$transaction([
        this.prisma.sesionMesa.create({
          data: { mesaId: mesa.id, clienteId: null, codigoSesion },
        }),
        this.prisma.mesa.update({
          where: { id: mesa.id },
          data: { estado: 'ocupada' },
        }),
      ])

      this.gateway.emitSesionAbierta(mesa.restauranteId, { sesionId: sesion.id, mesaId: mesa.id })
      return {
        sesionId: sesion.id,
        mesaId: mesa.id,
        restauranteId: mesa.restauranteId,
        codigoSesion,
        numeroMesa: mesa.numero,
        esNueva: true,
      }
    } catch (err) {
      // Un comensal abrió la misma mesa un instante antes (índice único parcial `sesion_mesa_mesa_id_activa_key`): se usa
      // su sesión, como si el mozo hubiera llegado después.
      if (!esUnicoViolado(err, 'SesionMesa', ['mesa_id'])) throw err
      const ganadora = await this.prisma.sesionMesa.findFirst({ where: { mesaId: mesa.id, estado: 'activa' } })
      if (!ganadora) throw new ConflictException(MENSAJE_OPERACION_SIMULTANEA)
      return {
        sesionId: ganadora.id,
        mesaId: mesa.id,
        restauranteId: mesa.restauranteId,
        codigoSesion: ganadora.codigoSesion,
        numeroMesa: mesa.numero,
        esNueva: false,
      }
    }
  }

  async open(dto: OpenSessionDto, authHeader?: string, ip?: string): Promise<OpenSessionResult> {
    if (!dto.tableCode && (!dto.restauranteId || !dto.pin)) {
      throw new BadRequestException('Debe proveer tableCode o restauranteId + pin')
    }

    // Sin IP (la conexión ya se cerró) todas comparten un contador: se limita de más, nunca de menos.
    const origen = normalizeIp(ip ?? '') || 'desconocida'
    this.aperturas.verificar(origen)
    this.aperturas.registrarFallo(origen)

    // Primero la mesa: si no existe (o es de otro restaurante) no se crea un cliente "Invitado" de más.
    const mesa = await this.resolveMesaContandoFallosDePin(dto, origen)

    const sesionActiva = await this.prisma.sesionMesa.findFirst({
      where: { mesaId: mesa.id, estado: 'activa' },
    })

    // Con el restaurante (o su marca) dado de baja no se abren mesas nuevas. Una sesión que ya está abierta se deja terminar
    // (docs/plan-consola-root.md, sección 6): quien vuelve a escanear el QR de su mesa, o se suma a ella, entra igual, porque
    // si no no podría pedir la cuenta ni pagar.
    if (!sesionActiva && !restauranteDisponible(mesa.restaurante)) {
      throw new ForbiddenException('Este restaurante no está disponible')
    }

    // Unirse a una sesión abierta en modo seguro pide el código (salvo el primer cliente de una sesión que abrió el staff).
    let esAnfitrionDeStaff = false
    if (sesionActiva) {
      esAnfitrionDeStaff = await this.validarIngresoASesionAbierta(sesionActiva, mesa, origen, dto.codigoSesion)
    }

    // Todas las validaciones que rechazan van antes: un rechazo no crea al cliente "Invitado".
    const clienteId = await this.resolveClienteId(authHeader)

    let sesionAUnirse = sesionActiva
    let sesionId = ''
    let codigoSesion = ''
    let esAnfitrion = false

    if (!sesionAUnirse) {
      codigoSesion = this.generateCodigoSesion()
      try {
        const [sesion] = await this.prisma.$transaction([
          this.prisma.sesionMesa.create({
            data: {
              mesaId: mesa.id,
              clienteId,
              codigoSesion,
              participantes: { create: { clienteId, orden: 1 } },
            },
          }),
          this.prisma.mesa.update({
            where: { id: mesa.id },
            data: { estado: 'ocupada' },
          }),
        ])
        sesionId = sesion.id
        esAnfitrion = true
        this.gateway.emitSesionAbierta(mesa.restauranteId, { sesionId, mesaId: mesa.id })
      } catch (err) {
        // Otra persona abrió esta misma mesa un instante antes: lo impide el índice único parcial
        // `sesion_mesa_mesa_id_activa_key`. Este escaneo pasa a ser el de un segundo cliente y entra con las mismas reglas
        // que si hubiera llegado después (en modo seguro, con el código).
        if (!esUnicoViolado(err, 'SesionMesa', ['mesa_id'])) throw err
        sesionAUnirse = await this.prisma.sesionMesa.findFirst({ where: { mesaId: mesa.id, estado: 'activa' } })
        if (!sesionAUnirse) throw new ConflictException(MENSAJE_OPERACION_SIMULTANEA)
        esAnfitrionDeStaff = await this.validarIngresoASesionAbierta(sesionAUnirse, mesa, origen, dto.codigoSesion)
      }
    }

    if (sesionAUnirse) {
      sesionId = sesionAUnirse.id
      codigoSesion = sesionAUnirse.codigoSesion
      esAnfitrion = esAnfitrionDeStaff

      const yaParticipa = await this.prisma.sesionMesaCliente.findUnique({
        where: { sesionId_clienteId: { sesionId, clienteId } },
      })

      if (!yaParticipa) {
        const count = await this.prisma.sesionMesaCliente.count({ where: { sesionId } })
        await this.prisma.sesionMesaCliente.create({
          data: { sesionId, clienteId, orden: count + 1 },
        })
      }
    }

    const payload: SessionJwtPayload = {
      sub: clienteId,
      tipo: 'cliente',
      sesionId,
      mesaId: mesa.id,
      restauranteId: mesa.restauranteId,
    }

    return {
      sesionId,
      mesaId: mesa.id,
      restauranteId: mesa.restauranteId,
      codigoSesion,
      clienteId,
      jwt: this.jwt.sign(payload),
      esAnfitrion,
      numeroMesa: mesa.numero,
      modoSesion: mesa.restaurante.modoSesion,
    }
  }

  async cerrarMesaAdmin(mesaId: string, usuario: UsuarioAutenticado): Promise<{ ok: boolean }> {
    const mesa = await this.prisma.mesa.findUnique({ where: { id: mesaId } })
    if (!mesa) throw new NotFoundException('Mesa no encontrada')
    await this.acceso.exigirRol(usuario.id, mesa.restauranteId, SALON)

    const sesion = await this.prisma.sesionMesa.findFirst({
      where: { mesaId, estado: 'activa' },
    })
    const sinSesionActiva = new NotFoundException('No hay sesión activa en esta mesa')
    if (!sesion) throw sinSesionActiva

    // Cerrar a mano cancela los pagos pendientes: con la mesa cerrada ya no se van a cobrar, y un cobro tardío no la
    // vuelve a cerrar. Si otro la cerró entre la búsqueda y acá, el helper no toca nada.
    const cerro = await runSerializableTransaction(
      this.prisma,
      (tx) => cerrarSesionDeMesa(tx, sesion.id, mesaId, new Date()),
      'cerrarMesaAdmin',
    )
    if (!cerro) throw sinSesionActiva

    this.gateway.emitSesionCerrada(mesa.restauranteId, sesion.id)

    return { ok: true }
  }

  async getSessionActiva(mesaId: string, usuario: UsuarioAutenticado): Promise<SessionActivaResult | null> {
    const mesa = await this.prisma.mesa.findUnique({ where: { id: mesaId } })
    if (!mesa) throw new NotFoundException('Mesa no encontrada')
    await this.acceso.exigirRol(usuario.id, mesa.restauranteId, SALON)

    const sesion = await this.prisma.sesionMesa.findFirst({
      where: { mesaId, estado: 'activa' },
    })
    if (!sesion) return null

    const [cantidadClientes, itemsParaTotal, llamadoActivoDb, pedidosDb] = await Promise.all([
      this.prisma.sesionMesaCliente.count({ where: { sesionId: sesion.id } }),
      this.prisma.pedidoItem.findMany({
        where: { pedido: { sesionId: sesion.id, estado: { not: 'cancelado' } } },
        select: { precioUnitario: true, cantidad: true, cantidadEditada: true },
      }),
      this.prisma.llamadoMozo.findFirst({
        where: { sesionId: sesion.id, estado: 'pendiente' },
        select: { id: true, motivo: true },
      }),
      this.prisma.pedido.findMany({
        where: { sesionId: sesion.id },
        orderBy: { createdAt: 'desc' },
        include: {
          items: {
            include: {
              item: { select: { nombre: true } },
              mods: {
                include: {
                  itemIngrediente: {
                    include: { ingrediente: { select: { nombre: true } } },
                  },
                },
              },
            },
          },
        },
      }),
    ])

    const totalAcumulado = totalDeItems(itemsParaTotal)

    return {
      sesionId: sesion.id,
      creadaEn: sesion.iniciadaEn.toISOString(),
      cantidadClientes,
      totalAcumulado,
      llamadoActivo: llamadoActivoDb
        ? { id: llamadoActivoDb.id, motivo: llamadoActivoDb.motivo ?? 'general' }
        : null,
      pedidos: pedidosDb.map((p) => ({
        id: p.id,
        estado: p.estado,
        createdAt: p.createdAt.toISOString(),
        items: p.items.map((pi) => ({
          id: pi.id,
          cantidad: pi.cantidad,
          cantidadEditada: pi.cantidadEditada,
          precioUnitario: Number(pi.precioUnitario),
          itemNombre: pi.item.nombre,
          modificaciones: pi.mods.map((mod) => ({
            ingredienteNombre: mod.itemIngrediente.ingrediente.nombre,
            tipo: mod.accion,
          })),
        })),
      })),
    }
  }

  /**
   * El rol en el restaurante lo exige la ruta (`@RequiereRolEn`). El filtro por mozo es de vista, no de seguridad: un
   * MOZO ve las sesiones de las mesas que tiene asignadas en el turno abierto más las sin asignar (`visibilidadDeMesas`).
   */
  async getSessionesActivas(restauranteId: string, usuario: UsuarioAutenticado) {
    const visibilidad = await visibilidadDeMesas(this.acceso, usuario.id, restauranteId)
    const sesiones = await this.prisma.sesionMesa.findMany({
      where: { mesa: { restauranteId, ...dondeMesaVisible(visibilidad) }, estado: 'activa' },
      include: {
        mesa: { select: { id: true, numero: true } },
        participantes: { select: { id: true } },
        pedidos: {
          include: {
            items: { select: { cantidad: true, cantidadEditada: true, precioUnitario: true } },
          },
        },
        pagos: { select: { metodo: true, estado: true, fechaCobro: true } },
      },
      orderBy: { iniciadaEn: 'asc' },
    })

    const now = Date.now()
    return sesiones.map((s) => {
      const cantidadItems = s.pedidos.reduce(
        (acc, p) => acc + p.items.reduce((sum, i) => sum + (i.cantidadEditada ?? i.cantidad), 0),
        0,
      )
      const totalAcumulado = totalDeItems(s.pedidos.flatMap((p) => p.items))
      const quierePagar = s.pagos.some(
        (p) => p.metodo === 'efectivo' && p.estado === 'pendiente' && !p.fechaCobro,
      )
      return {
        id: s.id,
        mesaId: s.mesa.id,
        mesaNumero: s.mesa.numero,
        tiempoTranscurrido: Math.floor((now - s.iniciadaEn.getTime()) / 60000),
        cantidadItems,
        cantidadPersonas: s.participantes.length,
        totalAcumulado,
        quierePagar,
      }
    })
  }

  /** El rol en el restaurante lo exige la ruta (`@RequiereRolEn`). */
  async getSessionesPagadas(restauranteId: string, fecha: string | undefined) {
    let fechaFilter: { gte: Date; lte: Date } | undefined
    if (fecha === 'hoy') {
      const inicio = new Date(); inicio.setHours(0, 0, 0, 0)
      const fin = new Date(); fin.setHours(23, 59, 59, 999)
      fechaFilter = { gte: inicio, lte: fin }
    } else if (fecha === 'ayer') {
      const inicio = new Date(); inicio.setDate(inicio.getDate() - 1); inicio.setHours(0, 0, 0, 0)
      const fin = new Date(); fin.setDate(fin.getDate() - 1); fin.setHours(23, 59, 59, 999)
      fechaFilter = { gte: inicio, lte: fin }
    }

    const sesiones = await this.prisma.sesionMesa.findMany({
      where: {
        mesa: { restauranteId },
        estado: 'cerrada',
        ...(fechaFilter ? { cerradaEn: fechaFilter } : {}),
        pagos: { some: { estado: 'aprobado' } },
      },
      include: {
        mesa: { select: { numero: true } },
        pedidos: {
          include: {
            items: { select: { cantidad: true, cantidadEditada: true, precioUnitario: true } },
          },
        },
        pagos: { include: { mozo: { select: { nombre: true } }, usuario: { select: { nombre: true } } } },
      },
      orderBy: { cerradaEn: 'desc' },
    })

    return sesiones.map((s) => {
      const pagosAprobados = s.pagos
        .filter((p) => p.estado === 'aprobado')
        .sort((a, b) => (a.fechaCobro?.getTime() ?? 0) - (b.fechaCobro?.getTime() ?? 0))

      const totalCobrado = totalDeItems(s.pedidos.flatMap((p) => p.items))

      let metodoPago: string
      let cobradoPorNombre: string | null
      let referenciaExterna: string | null
      let fechaCobro: string

      if (pagosAprobados.length === 1) {
        const pago = pagosAprobados[0]
        metodoPago = pago.metodo
        cobradoPorNombre = quienCobro(pago)
        referenciaExterna = pago.referenciaExterna ?? null
        fechaCobro = pago.fechaCobro?.toISOString() ?? s.cerradaEn?.toISOString() ?? ''
      } else if (pagosAprobados.length > 1) {
        metodoPago = 'mixto'
        cobradoPorNombre = null
        referenciaExterna = null
        const masReciente = pagosAprobados.reduce<Date | null>((latest, p) => {
          if (!p.fechaCobro) return latest
          if (!latest || p.fechaCobro > latest) return p.fechaCobro
          return latest
        }, null)
        fechaCobro = masReciente?.toISOString() ?? s.cerradaEn?.toISOString() ?? ''
      } else {
        metodoPago = 'desconocido'
        cobradoPorNombre = null
        referenciaExterna = null
        fechaCobro = s.cerradaEn?.toISOString() ?? ''
      }

      return {
        id: s.id,
        mesaNumero: s.mesa.numero,
        totalCobrado,
        metodoPago,
        cobradoPorNombre,
        referenciaExterna,
        fechaCobro,
        pagos: pagosAprobados.map((p) => ({
          id: p.id,
          metodo: p.metodo,
          estado: p.estado,
          cobradoPorNombre: quienCobro(p),
          referenciaExterna: p.referenciaExterna,
          fechaCobro: p.fechaCobro?.toISOString() ?? null,
        })),
      }
    })
  }

  /** El rol en el restaurante lo exige la ruta (`@RequiereRolEn`). */
  async getHistorialSesiones(
    restauranteId: string,
    desde: string | undefined,
    hasta: string | undefined,
  ) {
    const hoy = new Date().toISOString().slice(0, 10)
    const desdeStr = desde ?? hoy
    const hastaStr = hasta ?? hoy

    const desdeDate = new Date(`${desdeStr}T00:00:00.000Z`)
    const hastaDate = new Date(`${hastaStr}T23:59:59.999Z`)

    const sesiones = await this.prisma.sesionMesa.findMany({
      where: {
        mesa: { restauranteId },
        estado: 'cerrada',
        cerradaEn: { gte: desdeDate, lte: hastaDate },
      },
      include: {
        mesa: { select: { numero: true } },
        pedidos: {
          include: {
            items: {
              include: {
                item: { select: { nombre: true } },
                mods: {
                  include: {
                    itemIngrediente: {
                      include: { ingrediente: { select: { nombre: true } } },
                    },
                  },
                },
              },
            },
            ediciones: {
              include: { ...EDITOR_INCLUDE, itemsEliminados: true },
            },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
      orderBy: { cerradaEn: 'desc' },
    })

    return sesiones.map((s) => {
      const totalSesion = totalDeItems(s.pedidos.flatMap((p) => p.items))

      return {
        sesionId: s.id,
        mesaNumero: s.mesa.numero,
        iniciadaEn: s.iniciadaEn.toISOString(),
        cerradaEn: s.cerradaEn!.toISOString(),
        cantidadPedidos: s.pedidos.length,
        totalSesion,
        pedidos: s.pedidos.map((p) => {
          const totalPedido = totalDeItems(p.items)
          return {
            id: p.id,
            estado: p.estado,
            createdAt: p.createdAt.toISOString(),
            totalPedido,
            tieneEdiciones: p.ediciones.length > 0,
            items: p.items.map((pi) => ({
              id: pi.id,
              cantidad: pi.cantidad,
              cantidadEditada: pi.cantidadEditada,
              precioUnitario: Number(pi.precioUnitario),
              itemNombre: pi.item.nombre,
              mods: pi.mods.map((mod) => ({
                accion: mod.accion,
                ingredienteNombre: mod.itemIngrediente.ingrediente.nombre,
              })),
            })),
            ediciones: p.ediciones.map((e) => ({
              id: e.id,
              justificacion: e.justificacion,
              creadoEn: e.creadoEn.toISOString(),
              editor: editorDe(e),
              itemsEliminados: e.itemsEliminados.map((item) => ({
                itemNombre: item.itemNombre,
                cantidadAntes: item.cantidadAntes,
                cantidadDespues: item.cantidadDespues,
                precioUnitario: Number(item.precioUnitario),
                esAnulacion: item.cantidadDespues === 0,
              })),
            })),
          }
        }),
      }
    })
  }

  /**
   * Cobra el saldo de la sesión. Lo registra el salón del restaurante de la mesa, y queda a nombre de quien cobra
   * (`atribucionDelCobro`): un mozo, con su propio `Mozo`; un OWNER o GERENTE, con su cuenta y, si lo indica, un mozo.
   */
  async registrarCobro(
    sesionId: string,
    dto: RegistrarCobroDto,
    usuario: UsuarioAutenticado,
  ) {
    const sesion = await this.prisma.sesionMesa.findUnique({
      where: { id: sesionId },
      include: {
        mesa: { select: { id: true, numero: true, restauranteId: true } },
      },
    })
    if (!sesion) throw new NotFoundException('Sesión no encontrada')

    const { usuarioId, mozoId } = await atribucionDelCobro(this.prisma, this.acceso, usuario, sesion.mesa.restauranteId, dto.mozoId)
    // Filtro rápido; el que vale es el de adentro de la transacción.
    const yaCerrada = new BadRequestException('La sesión ya fue cerrada')
    if (sesion.cerradaEn !== null) throw yaCerrada

    const fechaCobro = new Date()
    const ahora = fechaCobro.getTime()
    const propina = new Prisma.Decimal(dto.propina ?? 0)

    const sesionCerrada = await runSerializableTransaction(this.prisma, async (tx) => {
      // Se vuelve a mirar dentro de la transacción: la mesa se puede haber cerrado (a mano o con otro cobro) después de
      // la lectura de arriba.
      const actual = await tx.sesionMesa.findUnique({ where: { id: sesionId }, select: { estado: true } })
      if (actual?.estado !== 'activa') throw yaCerrada

      const totalSesion = await this.divisionService.calcularTotalSesion(tx, sesionId)

      const pagosAprobadosPrevios = await tx.pago.findMany({
        where: { sesionId, estado: ESTADO_PAGO_APROBADO },
      })
      const totalYaCobrado = sumarMontos(pagosAprobadosPrevios.map((p) => p.monto))
      const saldoPendiente = restarMontos(totalSesion, totalYaCobrado)
      if (saldoPendiente <= 0) {
        throw new BadRequestException('Esta sesión ya está completamente pagada')
      }

      // La caja del cobro (#358), antes de cualquier escritura: un cierre del turno al mismo tiempo choca con este cobro
      // (P2034) y el pago no queda fuera del arqueo.
      const turnoCajaId = await cajaDelCobro(tx, sesion.mesa.restauranteId, dto.cajaId)

      // Pagos de Mercado Pago iniciados por un comensal y sin resolver. Cobrar la mesa los
      // cancela. Los recientes pueden estar en pleno checkout: piden confirmación.
      const pagosMpPendientes = await tx.pago.findMany({
        where: { sesionId, metodo: 'mercadopago', estado: ESTADO_PAGO_PENDIENTE },
      })
      const pagosMpRecientes = pagosMpPendientes.filter(
        (p) => ahora - p.createdAt.getTime() < VENTANA_MP_PENDIENTE_MS,
      )
      if (pagosMpRecientes.length > 0 && !dto.confirmarCancelacionPagosPendientes) {
        throw new ConflictException(mensajePagosMpRecientes(pagosMpRecientes, ahora))
      }
      if (pagosMpPendientes.length > 0) {
        await tx.pago.updateMany({
          where: { id: { in: pagosMpPendientes.map((p) => p.id) } },
          data: { estado: ESTADO_PAGO_CANCELADO },
        })
      }

      // Efectivo que un comensal pidió: es el pago que el mozo viene a cobrar, se reutiliza.
      const pagoEfectivoPendiente = await tx.pago.findFirst({
        where: { sesionId, metodo: 'efectivo', estado: ESTADO_PAGO_PENDIENTE },
      })

      if (pagoEfectivoPendiente) {
        await tx.pago.update({
          where: { id: pagoEfectivoPendiente.id },
          data: {
            estado: ESTADO_PAGO_APROBADO,
            monto: saldoPendiente,
            metodo: dto.metodoPago,
            mozoId,
            usuarioId,
            referenciaExterna: dto.referenciaExterna,
            fechaCobro,
            turnoCajaId,
            propina,
          },
        })
      } else {
        await tx.pago.create({
          data: {
            sesionId,
            monto: saldoPendiente,
            metodo: dto.metodoPago,
            estado: ESTADO_PAGO_APROBADO,
            mozoId,
            usuarioId,
            referenciaExterna: dto.referenciaExterna,
            fechaCobro,
            turnoCajaId,
            propina,
          },
        })
      }

      const pagosAprobados = await tx.pago.findMany({
        where: { sesionId, estado: ESTADO_PAGO_APROBADO },
      })
      const totalCubierto = sumarMontos(pagosAprobados.map((p) => p.monto))

      if (totalCubierto >= totalSesion) {
        // El helper cancela lo que quede pendiente (p. ej. un segundo efectivo). Si da false, se revierte el cobro.
        if (!(await cerrarSesionDeMesa(tx, sesionId, sesion.mesaId, fechaCobro))) throw yaCerrada
        return true
      }

      this.logger.warn(
        `registrarCobro: saldo cubierto (${totalCubierto}) no alcanza el total de la sesión ${sesionId} (${totalSesion}), no se cierra la sesión`,
      )
      return false
    }, 'registrarCobro').catch((err: unknown) => {
      throw traducirOperacionSimultanea(err)
    })

    if (sesionCerrada) {
      this.gateway.emitSesionCobrada(sesion.mesa.restauranteId, {
        sesionId,
        mesaId: sesion.mesaId,
        mesaNumero: sesion.mesa.numero,
      })
    }

    return { ok: true }
  }

  // ── Helpers ────────────────────────────────────────────────────────────

  /**
   * El cliente que abre la mesa. La ruta es pública: el token solo dice a nombre de quién queda, no da permisos. Llega
   * el de la cuenta de Supabase (Fase 4b de docs/auth/specs/auth.md), que se verifica con el JWKS del proyecto (ES256
   * o RS256). Sin token, o con uno que no sirve, entra como invitado.
   */
  /**
   * Las reglas para entrar a una sesión que ya está abierta. Devuelve si quien entra es el anfitrión de una sesión que abrió
   * el personal (el primer cliente real, que entra sin código); si no, en modo seguro pide el código de la sesión.
   */
  private async validarIngresoASesionAbierta(
    sesionActiva: SesionMesa,
    mesa: { id: string; restaurante: { modoSesion: string } },
    origen: string,
    codigoSesion: string | undefined,
  ): Promise<boolean> {
    // Si la sesión fue abierta por staff (clienteId = null), el primer cliente real se convierte en anfitrión sin PIN.
    const esSesionStaff = sesionActiva.clienteId === null
    const yaHayParticipantes = (await this.prisma.sesionMesaCliente.count({ where: { sesionId: sesionActiva.id } })) > 0
    const esAnfitrionDeStaff = esSesionStaff && !yaHayParticipantes

    if (!esAnfitrionDeStaff && mesa.restaurante.modoSesion === 'seguro') {
      if (!codigoSesion) {
        throw new ForbiddenException('Esta mesa requiere código de sesión para unirse')
      }
      const deEstaIp = `${mesa.id}|${origen}`
      this.intentosCodigoSesion.verificar(deEstaIp)
      this.intentosCodigoDeLaMesa.verificar(mesa.id)
      if (codigoSesion !== sesionActiva.codigoSesion) {
        this.intentosCodigoSesion.registrarFallo(deEstaIp)
        this.intentosCodigoDeLaMesa.registrarFallo(mesa.id)
        throw new ForbiddenException('Código de sesión incorrecto')
      }
    }
    return esAnfitrionDeStaff
  }

  private async resolveClienteId(authHeader?: string): Promise<string> {
    if (authHeader?.startsWith('Bearer ')) {
      const clienteId = await this.cuentas.clienteDe(authHeader.slice(7))
      if (clienteId) return clienteId
    }
    const guest = await this.prisma.cliente.create({ data: { nombre: 'Invitado' } })
    return guest.id
  }

  /**
   * resolveMesa, con el límite de intentos del PIN: si esa IP (o el restaurante entero) está bloqueada responde 429 sin
   * buscar la mesa, y un PIN que no existe cuenta como fallo. El ingreso por QR no pasa por este límite.
   */
  private async resolveMesaContandoFallosDePin(dto: OpenSessionDto, origen: string) {
    if (dto.tableCode) return this.resolveMesa(dto)

    const restauranteId = dto.restauranteId!
    const deEstaIp = `${restauranteId}|${origen}`
    this.intentosPin.verificar(deEstaIp)
    this.intentosPinDelRestaurante.verificar(restauranteId)
    try {
      return await this.resolveMesa(dto)
    } catch (e) {
      if (e instanceof NotFoundException) {
        this.intentosPin.registrarFallo(deEstaIp)
        this.intentosPinDelRestaurante.registrarFallo(restauranteId)
      }
      throw e
    }
  }

  /**
   * La mesa por el código del QR (`tableCode`) o por el PIN del restaurante. Si junto con el QR llega `restauranteId`
   * (la persona eligió un restaurante en la app), la mesa tiene que ser de ese restaurante. El PIN ya se busca dentro
   * del restaurante.
   */
  private async resolveMesa(dto: OpenSessionDto) {
    const where = dto.tableCode
      ? { qrToken: dto.tableCode, activo: true }
      : { restauranteId: dto.restauranteId!, pin: dto.pin!, activo: true }

    const mesa = await this.prisma.mesa.findFirst({
      where,
      include: { restaurante: { select: { modoSesion: true, ...SELECT_DISPONIBILIDAD } } },
    })

    if (!mesa) throw new NotFoundException('Mesa no encontrada')
    if (dto.tableCode && dto.restauranteId && mesa.restauranteId !== dto.restauranteId) {
      throw new ConflictException('Ese QR no es de este restaurante')
    }
    return mesa
  }

  /** El código con el que otros comensales se unen a la mesa en modo seguro: de un CSPRNG, no de `Math.random`. */
  private generateCodigoSesion(): string {
    return String(randomInt(1, 1000)).padStart(3, '0')
  }
}
