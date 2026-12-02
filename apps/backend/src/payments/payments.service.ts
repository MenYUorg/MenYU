import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { MenyuGateway } from '../gateway/menyu.gateway'
import { MercadoPagoProvider } from './providers/mercado-pago.provider'
import { MercadoPagoOAuthService } from './mercado-pago-oauth.service'
import { DivisionService } from '../comensales/division.service'
import { PaymentStatus } from './providers/payment-provider.interface'
import { isAllowedOrigin } from '../common/is-allowed-origin'
import { runSerializableTransaction } from '../common/run-serializable-transaction'
import { SELECT_DISPONIBILIDAD, restauranteDisponible } from '../common/restaurante-disponible'
import { atribucionDelCobro } from '../common/atribucion-del-cobro'
import { aCentavos, restarMontos, sumarMontos } from '../common/montos'
import { cerrarSesionDeMesa } from '../common/cerrar-sesion-de-mesa'
import { cajaDeMercadoPago, cajaDelCobro } from '../caja/caja-del-cobro'
import { MENSAJE_MP_NO_DISPONIBLE, traducirOperacionSimultanea } from '../caja/conflictos'
import { AccesoService } from '../auth/supabase/acceso.service'
import { UsuarioAutenticado } from '../auth/supabase/usuario-autenticado'
import { ConfirmarEfectivoDto } from './dto/confirmar-efectivo.dto'
import { MercadoPagoNoConectadoError, mensajeDelError } from './clasificar-error-del-webhook'
import {
  ESTADO_PAGO_PENDIENTE,
  ESTADO_PAGO_APROBADO,
  ESTADO_PAGO_CANCELADO,
} from '../common/estado-pago.constant'
import {
  MOTIVO_REVISION_APROBADO_DE_MAS,
  MOTIVO_REVISION_APROBADO_SIN_TURNO,
  MOTIVO_REVISION_APROBADO_SOBRE_CANCELADO,
  MOTIVO_REVISION_APROBADO_SOBRE_SESION_CERRADA,
  MotivoRevision,
} from '../common/motivo-revision.constant'

const MP_STATUS_MAP: Record<PaymentStatus, string> = {
  APROBADO: 'aprobado',
  PENDIENTE: 'pendiente',
  RECHAZADO: 'rechazado',
  EN_PROCESO: 'pendiente',
}

export interface SesionResumen {
  sesionId: string
  mesaNumero: string
  estado: 'activa' | 'efectivo_solicitado' | 'mp_pendiente' | 'cerrada'
  total: number
  pedidos: { id: string; total: number; estado: string }[]
  pagos: { id: string; metodo: string; estado: string; monto: number }[]
  cerradaEn?: string
}

/** Un pago marcado para revisión, como lo devuelve `GET /payments/requieren-revision`. */
export interface PagoParaRevision {
  pagoId: string
  sesionId: string
  mesaNumero: string
  monto: number
  metodo: string
  estado: string
  motivo: string | null
  referenciaExterna: string | null
  fechaCobro: string | null
  creadoEn: string
}

const MENSAJE_REVISION_YA_RESUELTA = 'Este pago ya estaba resuelto'

/** Tope de `listarPagosParaRevision`. */
export const MAX_PAGOS_PARA_REVISION = 200

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: MenyuGateway,
    private readonly mpProvider: MercadoPagoProvider,
    private readonly mpOAuth: MercadoPagoOAuthService,
    private readonly divisionService: DivisionService,
    private readonly acceso: AccesoService,
  ) {}

  /** El rol en el restaurante lo exige la ruta (`@RequiereRolEn`). */
  async getSesiones(restauranteId: string): Promise<SesionResumen[]> {
    const sesiones = await this.prisma.sesionMesa.findMany({
      where: { mesa: { restauranteId } },
      include: {
        mesa: { select: { numero: true } },
        pedidos: {
          include: {
            items: true,
          },
        },
        pagos: true,
      },
      orderBy: { iniciadaEn: 'desc' },
      take: 100,
    })

    return sesiones.map((sesion) => {
      const total = sesion.pedidos.reduce(
        (acc, pedido) =>
          acc +
          pedido.items.reduce(
            (s, item) => s + Number(item.precioUnitario) * item.cantidad,
            0,
          ),
        0,
      )

      let estado: SesionResumen['estado']
      if (sesion.estado === 'cerrada') {
        estado = 'cerrada'
      } else if (
        sesion.pagos.some((p) => p.estado === 'pendiente' && p.metodo === 'mercadopago')
      ) {
        estado = 'mp_pendiente'
      } else if (sesion.pagos.some((p) => p.metodo === 'efectivo' && p.estado !== 'aprobado')) {
        estado = 'efectivo_solicitado'
      } else {
        estado = 'activa'
      }

      return {
        sesionId: sesion.id,
        mesaNumero: sesion.mesa.numero,
        estado,
        total,
        pedidos: sesion.pedidos.map((p) => ({
          id: p.id,
          total: p.items.reduce(
            (s, i) => s + Number(i.precioUnitario) * i.cantidad,
            0,
          ),
          estado: p.estado,
        })),
        pagos: sesion.pagos.map((p) => ({
          id: p.id,
          metodo: p.metodo,
          estado: p.estado,
          monto: Number(p.monto),
        })),
        cerradaEn: sesion.cerradaEn?.toISOString(),
      }
    })
  }

  /**
   * Los pagos que el webhook marcó para revisión (`requiereRevision`), del restaurante y más nuevos primero. El rol lo
   * exige la ruta (`@RequiereRolEn`). Sin los ya resueltos (`resolverRevisionDePago`). Con tope: si nadie los resuelve la lista crece.
   * `select` explícito: ni comensales ni quién cobró.
   */
  async listarPagosParaRevision(restauranteId: string): Promise<PagoParaRevision[]> {
    const pagos = await this.prisma.pago.findMany({
      where: { requiereRevision: true, revisionResueltaEn: null, sesion: { mesa: { restauranteId } } },
      select: {
        id: true,
        sesionId: true,
        monto: true,
        metodo: true,
        estado: true,
        motivoRevision: true,
        referenciaExterna: true,
        fechaCobro: true,
        createdAt: true,
        sesion: { select: { mesa: { select: { numero: true } } } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: MAX_PAGOS_PARA_REVISION,
    })

    return pagos.map((p) => ({
      pagoId: p.id,
      sesionId: p.sesionId,
      mesaNumero: p.sesion.mesa.numero,
      monto: Number(p.monto),
      metodo: p.metodo,
      estado: p.estado,
      motivo: p.motivoRevision,
      referenciaExterna: p.referenciaExterna,
      fechaCobro: p.fechaCobro?.toISOString() ?? null,
      creadoEn: p.createdAt.toISOString(),
    }))
  }

  /**
   * Registra que alguien atendió un pago marcado para revisión (OWNER o GERENTE: lo exige la ruta). No mueve plata ni toca
   * el pago: guarda cuándo, quién y una nota opcional, y el pago sale de la lista. `requiereRevision` queda en true.
   * 404 si el pago no es de ese restaurante (o no existe: no se distingue); 409 si ya estaba resuelto o no estaba marcado.
   * El `updateMany` lleva las condiciones en el WHERE: de dos resoluciones simultáneas gana una y la otra recibe el 409.
   */
  async resolverRevisionDePago(pagoId: string, restauranteId: string, nota: string | undefined, usuario: UsuarioAutenticado) {
    const pago = await this.prisma.pago.findFirst({
      where: { id: pagoId, sesion: { mesa: { restauranteId } } },
      select: { requiereRevision: true, revisionResueltaEn: true },
    })
    if (!pago) throw new NotFoundException('Pago no encontrado')
    if (pago.revisionResueltaEn) throw new ConflictException(MENSAJE_REVISION_YA_RESUELTA)
    if (!pago.requiereRevision) throw new ConflictException('Este pago no estaba marcado para revisión')

    const { count } = await this.prisma.pago.updateMany({
      where: { id: pagoId, requiereRevision: true, revisionResueltaEn: null },
      data: { revisionResueltaEn: new Date(), revisionResueltaPorUsuarioId: usuario.id, revisionNota: nota?.trim() || null },
    })
    if (count === 0) throw new ConflictException(MENSAJE_REVISION_YA_RESUELTA)
    return { ok: true }
  }

  async solicitarEfectivo(sesionId: string) {
    // Serializable: dos pedidos de efectivo simultáneos no pueden crear dos filas. El segundo
    // choca (P2034), se reintenta una vez y ahí ya ve el pendiente del primero.
    // Sin I/O externa adentro: los eventos de socket salen después del commit.
    const resultado = await runSerializableTransaction(
      this.prisma,
      async (tx) => {
        const sesion = await tx.sesionMesa.findUnique({
          where: { id: sesionId },
          include: {
            mesa: {
              select: {
                id: true,
                numero: true,
                restauranteId: true,
                restaurante: { select: SELECT_DISPONIBILIDAD },
              },
            },
          },
        })
        if (!sesion) throw new NotFoundException('Sesión no encontrada')
        if (sesion.cerradaEn !== null) throw new BadRequestException('La sesión ya fue cerrada')
        // El efectivo lo cobra el mozo, y con el restaurante (o su marca) dado de baja el personal perdió el acceso:
        // recibe 403 al confirmarlo. El pedido quedaba pendiente para siempre, con un llamado que nadie podía atender
        // (entrega 4.7 de docs/auth/specs/auth.md). A esa mesa le queda Mercado Pago, que no pasa por el personal.
        if (!restauranteDisponible(sesion.mesa.restaurante)) {
          throw new ForbiddenException('Este restaurante no está disponible')
        }

        // Un efectivo ya pedido y sin cobrar se reutiliza; uno aprobado o cancelado no cuenta.
        const existing = await tx.pago.findFirst({
          where: { sesionId, metodo: 'efectivo', estado: ESTADO_PAGO_PENDIENTE },
        })
        if (existing) return { creado: false as const, pagoId: existing.id }

        const { total, saldo: monto } = await this.saldoPendienteSesion(sesionId, tx)

        const pago = await tx.pago.create({
          data: { sesionId, monto, metodo: 'efectivo', estado: ESTADO_PAGO_PENDIENTE },
        })

        // Reemplazar cualquier llamado pendiente y crear uno con motivo pedir_cuenta
        await tx.llamadoMozo.deleteMany({
          where: { sesionId, estado: 'pendiente' },
        })
        const llamado = await tx.llamadoMozo.create({
          data: { sesionId, motivo: 'pedir_cuenta' },
        })

        return { creado: true as const, sesion, pago, llamado, totalAcumulado: total }
      },
      'solicitarEfectivo',
    )

    if (!resultado.creado) {
      return { pagoId: resultado.pagoId, sesionId, estado: 'efectivo_solicitado' }
    }

    const { sesion, pago, llamado, totalAcumulado } = resultado

    this.gateway.emitMozoCalled(sesion.mesa.restauranteId, {
      llamadoId: llamado.id,
      sesionId,
      mesaNumero: sesion.mesa.numero,
      motivo: 'pedir_cuenta',
    })

    this.gateway.emitQuierePagar(sesion.mesa.restauranteId, {
      sesionId,
      mesaId: sesion.mesa.id,
      mesaNumero: sesion.mesa.numero,
      totalAcumulado,
    })

    return { pagoId: pago.id, sesionId, estado: 'efectivo_solicitado' }
  }

  /** Lo confirma el salón del restaurante del pago, y queda a nombre de quien cobra (`atribucionDelCobro`). */
  async confirmarEfectivo(dto: ConfirmarEfectivoDto, usuario: UsuarioAutenticado) {
    const { pagoId } = dto
    const fechaCobro = new Date()
    const propina = new Prisma.Decimal(dto.propina ?? 0)

    const pago = await this.prisma.pago.findUnique({
      where: { id: pagoId },
      include: { sesion: { select: { mesaId: true, mesa: { select: { restauranteId: true } } } } },
    })
    if (!pago || pago.metodo !== 'efectivo') {
      throw new NotFoundException('Pago en efectivo no encontrado')
    }
    const { usuarioId, mozoId } = await atribucionDelCobro(
      this.prisma,
      this.acceso,
      usuario,
      pago.sesion.mesa.restauranteId,
      dto.mozoId,
    )
    // Un cobro ya confirmado (o cancelado) no se vuelve a confirmar: le cambiaría el autor y la fecha.
    const yaNoPendiente = new ConflictException('Ese pago ya no está pendiente')
    if (pago.estado !== ESTADO_PAGO_PENDIENTE) throw yaNoPendiente

    // Un efectivo pendiente de una mesa que ya se cerró no se confirma: le pisaría `cerradaEn` y liberaría una mesa que
    // puede tener otra sesión abierta.
    const sesionNoActiva = new ConflictException('La sesión ya no está activa')

    return runSerializableTransaction(this.prisma, async (tx) => {
      const sesion = await tx.sesionMesa.findUnique({ where: { id: pago.sesionId }, select: { estado: true } })
      if (sesion?.estado !== 'activa') throw sesionNoActiva

      // La caja del cobro (#358), antes de aprobar: un cierre del turno al mismo tiempo choca con este cobro (P2034) y el
      // pago no queda fuera del arqueo.
      const turnoCajaId = await cajaDelCobro(tx, pago.sesion.mesa.restauranteId, dto.cajaId)

      // El estado se vuelve a mirar al escribir: otro cobro, el webhook o el reintento de esta transacción pueden haberlo
      // cambiado después de la lectura de arriba.
      const { count } = await tx.pago.updateMany({
        where: { id: pagoId, estado: ESTADO_PAGO_PENDIENTE },
        data: { estado: ESTADO_PAGO_APROBADO, fechaCobro, mozoId, usuarioId, turnoCajaId, propina },
      })
      if (count === 0) throw yaNoPendiente

      const totalSesion = await this.divisionService.calcularTotalSesion(tx, pago.sesionId)
      const pagosAprobados = await tx.pago.findMany({
        where: { sesionId: pago.sesionId, estado: 'aprobado' },
      })
      const totalCubierto = sumarMontos(pagosAprobados.map((p) => p.monto))
      const sesionCubierta = totalCubierto >= totalSesion

      // La mesa quedó cobrada: el helper cancela lo que siga pendiente (p. ej. un MP que un comensal inició). El pago de
      // este cobro ya está aprobado, no entra. Si otro la cerró en el medio, se revierte la aprobación.
      if (sesionCubierta && !(await cerrarSesionDeMesa(tx, pago.sesionId, pago.sesion.mesaId, fechaCobro))) {
        throw sesionNoActiva
      }

      return { sesionId: pago.sesionId, estado: sesionCubierta ? 'cerrada' : 'activa' }
    }, 'confirmarEfectivo').catch((err: unknown) => {
      throw traducirOperacionSimultanea(err)
    })
  }

  async crearPreferenciaMercadoPago(sesionId: string, origin?: string) {
    // Antes de crear nada: si la sesión no existe o el restaurante no conectó Mercado Pago,
    // se falla acá y no queda ninguna fila pendiente.
    const sesionPrevia = await this.prisma.sesionMesa.findUnique({
      where: { id: sesionId },
      select: { mesa: { select: { restauranteId: true } } },
    })
    if (!sesionPrevia) throw new NotFoundException('Sesión no encontrada')
    const restauranteId = sesionPrevia.mesa.restauranteId
    const accessToken = await this.mpOAuth.getAccessTokenDecrypted(restauranteId)
    const frontendOrigin = this.resolveFrontendOrigin(origin)

    // Fase 1: transacción serializable, sin I/O externa adentro (un reintento por P2034
    // repetiría la llamada HTTP). Nunca se reutiliza una fila: cada intento cancela los MP
    // pendientes de la sesión y crea uno nuevo con el saldo actual.
    const { pago, monto } = await runSerializableTransaction(
      this.prisma,
      async (tx) => {
        // Una mesa ya cerrada no se cobra. Va adentro de la transacción: un cierre en paralelo choca (P2034) y el
        // reintento ya la ve cerrada.
        const sesion = await tx.sesionMesa.findUnique({ where: { id: sesionId }, select: { estado: true } })
        if (sesion?.estado !== 'activa') throw new BadRequestException('La sesión ya fue cerrada')
        const { saldo: monto } = await this.saldoPendienteSesion(sesionId, tx)
        // Sin turno abierto no se cobra (#358): ni se cancelan los pendientes ni se crea el pago. La caja no se guarda
        // acá: el pago va a la caja que esté abierta cuando MP lo apruebe (el webhook).
        if (!(await cajaDeMercadoPago(tx, restauranteId))) throw new BadRequestException(MENSAJE_MP_NO_DISPONIBLE)
        await tx.pago.updateMany({
          where: { sesionId, metodo: 'mercadopago', estado: ESTADO_PAGO_PENDIENTE },
          data: { estado: ESTADO_PAGO_CANCELADO },
        })
        const pago = await tx.pago.create({
          data: { sesionId, monto, metodo: 'mercadopago', estado: ESTADO_PAGO_PENDIENTE },
        })
        return { pago, monto }
      },
      'crearPreferenciaMercadoPago',
    ).catch((err: unknown) => {
      throw traducirOperacionSimultanea(err)
    })

    // Fase 2: I/O externa (Mercado Pago), fuera de la transacción. Si falla, la fila nueva
    // quedaría pendiente sin preferencia: se cancela para no dejar un MP fantasma.
    try {
      const preference = await this.mpProvider.createPreference({
        restauranteId,
        sesionId,
        pagoId: pago.id,
        monto,
        descripcion: `Pago ${pago.id}`,
        externalReference: pago.id,
        accessToken,
        ...(frontendOrigin
          ? {
              successUrl: `${frontendOrigin}/pago/exitoso`,
              failureUrl: `${frontendOrigin}/pago/fallido`,
              pendingUrl: `${frontendOrigin}/pago/pendiente`,
            }
          : {}),
      })
      return { initPoint: preference.initPoint, preferenceId: preference.id }
    } catch (err) {
      await this.prisma.pago
        .updateMany({
          where: { id: pago.id, estado: ESTADO_PAGO_PENDIENTE },
          data: { estado: ESTADO_PAGO_CANCELADO },
        })
        .catch((e) =>
          this.logger.error(
            `crearPreferenciaMercadoPago: no se pudo cancelar el pago ${pago.id} tras el fallo de MP`,
            e,
          ),
        )
      throw err
    }
  }

  // Deriva las back_urls del Origin del request (validado contra la misma whitelist que CORS)
  // en vez de una FRONTEND_URL fija, para no depender de la URL de preview de Vercel de cada rama de QA.
  private resolveFrontendOrigin(origin?: string): string | undefined {
    if (!origin) {
      this.logger.debug('crearPreferenciaMercadoPago: sin header Origin, uso fallback FRONTEND_URL')
      return undefined
    }
    const cleanOrigin = origin.replace(/\/+$/, '')
    if (!isAllowedOrigin(cleanOrigin)) {
      this.logger.debug(
        `crearPreferenciaMercadoPago: origin "${cleanOrigin}" no matchea la whitelist de CORS, uso fallback FRONTEND_URL`,
      )
      return undefined
    }
    return cleanOrigin
  }

  private async saldoPendienteSesion(
    sesionId: string,
    client: Prisma.TransactionClient = this.prisma,
  ): Promise<{ total: number; saldo: number }> {
    const total = await this.divisionService.calcularTotalSesion(client, sesionId)

    const pagosAprobados = await client.pago.findMany({
      where: { sesionId, estado: 'aprobado' },
    })
    const totalYaCobrado = sumarMontos(pagosAprobados.map((p) => p.monto))

    const saldo = restarMontos(total, totalYaCobrado)
    if (saldo <= 0) {
      throw new BadRequestException('Esta sesión ya está completamente pagada')
    }
    return { total, saldo }
  }

  async procesarWebhookMercadoPago(
    restauranteId: string,
    pagoId: string,
    query: Record<string, string>,
  ) {
    // Lo que se puede decidir con la base va antes de pedirle nada a MP. Volver sin lanzar es "no procesable": el
    // controller responde 200 y MP no reintenta. Lo que lance lo clasifica clasificarErrorDelWebhook.
    const pagoActual = await this.prisma.pago.findUnique({
      where: { id: pagoId },
      include: { sesion: { select: { mesaId: true, mesa: { select: { restauranteId: true } } } } },
    })
    if (!pagoActual) {
      this.logger.warn(`procesarWebhookMercadoPago: pago ${pagoId} no encontrado, ignorando notificación`)
      return
    }
    // La URL la arma quien llama: con el restaurante de otro, se consultaría a MP con el token equivocado.
    if (pagoActual.sesion.mesa.restauranteId !== restauranteId) {
      this.logger.warn(
        `procesarWebhookMercadoPago: el pago ${pagoId} no es del restaurante ${restauranteId} de la URL, ` +
          `ignorando notificación (sesionId=${pagoActual.sesionId})`,
      )
      return
    }
    // metodo no cambia mientras el pago está en este flujo.
    if (pagoActual.metodo !== 'mercadopago') {
      this.logger.warn(
        `procesarWebhookMercadoPago: el pago ${pagoId} no es de Mercado Pago (metodo=${pagoActual.metodo}), ` +
          `ignorando notificación (sesionId=${pagoActual.sesionId})`,
      )
      return
    }

    // getAccessTokenDecrypted solo tira BadRequest cuando el restaurante no tiene MP conectado. Para el webhook no es
    // un 400: hay que reconectar, y MP tiene que reintentar mientras tanto.
    const accessToken = await this.mpOAuth.getAccessTokenDecrypted(restauranteId).catch((err: unknown) => {
      throw err instanceof BadRequestException ? new MercadoPagoNoConectadoError() : err
    })
    const resultado = await this.mpProvider.processWebhook(query, accessToken)
    const estadoInterno = MP_STATUS_MAP[resultado.status]

    // La notificación tiene que ser de ESTE pago. Va antes de la transacción: externalReference viene de MP. Con el
    // provider actual, las notificaciones de relleno (tópico desconocido, payment sin order) traen externalReference ''
    // y caen acá.
    if (resultado.externalReference !== pagoId) {
      this.logger.warn(
        `procesarWebhookMercadoPago: externalReference "${resultado.externalReference}" no coincide con pagoId ${pagoId}, ` +
          `ignorando notificación (sesionId=${pagoActual.sesionId}, merchantOrderId=${resultado.externalId})`,
      )
      return
    }

    if (pagoActual.referenciaExterna === resultado.externalId && pagoActual.estado === estadoInterno) {
      return
    }

    const detalle =
      `sesionId=${pagoActual.sesionId}, pagoId=${pagoId}, restauranteId=${restauranteId}, ` +
      `merchantOrderId=${resultado.externalId}`

    const sesionCerrada = await runSerializableTransaction(this.prisma, async (tx) => {
      // Estados finales: aprobado y cancelado no los cambia el webhook. Se lee acá, dentro de la tx, porque
      // registrarCobro puede cancelar el pago entre la lectura de arriba y este punto.
      const actual = await tx.pago.findUnique({
        where: { id: pagoId },
        select: { estado: true, referenciaExterna: true, requiereRevision: true },
      })
      // Si ya tenía una marca, no se pisa el motivo: queda el primero, también entre dos marcas de esta misma
      // notificación (sin turno y después sesión cerrada). Vive dentro del callback: el reintento por P2034 arranca de
      // nuevo desde la foto de `actual`.
      let yaMarcado = actual?.requiereRevision ?? false
      // El motivo que escribió esta notificación (no uno de antes): es el único que 'aprobado-de-mas' puede reemplazar.
      let motivoDeEstaNotificacion: MotivoRevision | null = null
      const marcar = (motivo: MotivoRevision) => {
        if (yaMarcado) return { requiereRevision: true }
        yaMarcado = true
        motivoDeEstaNotificacion = motivo
        return { requiereRevision: true, motivoRevision: motivo }
      }
      // Cobrado de más: pisa a 'aprobado-sin-turno' de esta misma notificación (es el que pide devolver plata); con
      // cualquier otro motivo previo se comporta como `marcar`.
      const marcarAprobadoDeMas = () => {
        if (motivoDeEstaNotificacion !== MOTIVO_REVISION_APROBADO_SIN_TURNO) return marcar(MOTIVO_REVISION_APROBADO_DE_MAS)
        motivoDeEstaNotificacion = MOTIVO_REVISION_APROBADO_DE_MAS
        return { requiereRevision: true, motivoRevision: MOTIVO_REVISION_APROBADO_DE_MAS }
      }

      // Primera excepción a "el webhook no toca estados finales" (B-17): un MP aprobado sobre un pago cancelado cuya mesa
      // sigue abierta. Pasa cuando el comensal abre dos preferencias (la segunda cancela la primera) y paga la primera: la
      // plata entró y nadie la cobró, así que el pago se revive y sigue el camino normal de aprobación. Un pago ya marcado
      // por una notificación anterior no se revive: alguien pudo haber devuelto la plata. La sesión se lee solo si hace falta.
      const revivir =
        actual?.estado === ESTADO_PAGO_CANCELADO &&
        estadoInterno === ESTADO_PAGO_APROBADO &&
        !actual.requiereRevision &&
        (await tx.sesionMesa.findUnique({ where: { id: pagoActual.sesionId }, select: { estado: true } }))?.estado === 'activa'

      if (
        actual &&
        !revivir &&
        (actual.estado === ESTADO_PAGO_APROBADO || actual.estado === ESTADO_PAGO_CANCELADO)
      ) {
        if (actual.estado === ESTADO_PAGO_CANCELADO && estadoInterno === ESTADO_PAGO_APROBADO) {
          // Segunda excepción: la plata entró por un pago que ya estaba cancelado y la mesa ya no está abierta (o el pago ya
          // tenía una marca). El pago sigue cancelado (la mesa ya se cobró por otro lado), pero queda marcado para devolverla
          // a mano, y con la orden de MP para encontrarla si todavía no tenía referencia. No cambia el estado ni nada más.
          // Una notificación repetida sobre un pago ya marcado y con referencia no tiene nada nuevo que escribir.
          if (!actual.requiereRevision || !actual.referenciaExterna) {
            await tx.pago.update({
              where: { id: pagoId },
              data: {
                ...marcar(MOTIVO_REVISION_APROBADO_SOBRE_CANCELADO),
                ...(actual.referenciaExterna ? {} : { referenciaExterna: resultado.externalId }),
              },
            })
          }
          this.logger.warn(
            `procesarWebhookMercadoPago: MP informó aprobado para un pago cancelado; devolución manual pendiente (${detalle})`,
          )
        } else if (actual.estado !== estadoInterno) {
          this.logger.warn(`procesarWebhookMercadoPago: transición ignorada ${actual.estado} → ${estadoInterno} (${detalle})`)
        }
        return false
      }

      // La caja del pago (#358), antes de aprobarlo y solo si se aprueba: la abierta más antigua del turno abierto. Sin
      // turno, el pago se aprueba igual (la plata entró), sin caja y marcado. Un cierre del turno al mismo tiempo choca
      // acá (P2034), y el reintento ya lo ve cerrado.
      const aprueba = estadoInterno === 'aprobado'
      const turnoCajaId = aprueba ? await cajaDeMercadoPago(tx, restauranteId) : null
      await tx.pago.update({
        where: { id: pagoId },
        data: {
          estado: estadoInterno,
          referenciaExterna: resultado.externalId,
          ...(aprueba
            ? { fechaCobro: new Date(), turnoCajaId, ...(turnoCajaId ? {} : marcar(MOTIVO_REVISION_APROBADO_SIN_TURNO)) }
            : {}),
        },
      })

      if (!aprueba) return false
      if (!turnoCajaId) {
        this.logger.warn(`procesarWebhookMercadoPago: MP aprobado sin turno abierto; queda sin caja, revisar (${detalle})`)
      }

      // La plata entró por una sesión que ya no está activa (la cerraron a mano o la cobró el mozo): el pago queda
      // aprobado y marcado, cubra o no el total, y la sesión y la mesa no se tocan (la mesa puede tener otra sesión).
      const marcarSesionCerrada = async () => {
        await tx.pago.update({ where: { id: pagoId }, data: marcar(MOTIVO_REVISION_APROBADO_SOBRE_SESION_CERRADA) })
        this.logger.warn(`procesarWebhookMercadoPago: MP aprobado sobre una sesión ya cerrada; revisar (${detalle})`)
        return false
      }
      const sesion = await tx.sesionMesa.findUnique({ where: { id: pagoActual.sesionId }, select: { estado: true } })
      if (sesion?.estado !== 'activa') return marcarSesionCerrada()

      const totalSesion = await this.divisionService.calcularTotalSesion(tx, pagoActual.sesionId)
      const pagosAprobados = await tx.pago.findMany({
        where: { sesionId: pagoActual.sesionId, estado: 'aprobado' },
      })
      const totalCubierto = sumarMontos(pagosAprobados.map((p) => p.monto))
      const sesionCubierta = totalCubierto >= totalSesion

      if (!sesionCubierta) return false

      // La mesa quedó cobrada: el helper cancela lo que siga pendiente (p. ej. un efectivo que un comensal pidió). El
      // pago de este webhook ya está aprobado, no entra.
      if (await cerrarSesionDeMesa(tx, pagoActual.sesionId, pagoActual.sesion.mesaId, new Date())) {
        // Lo cobrado supera el total (el monto del pago quedó viejo): la mesa se cerró igual y la diferencia se devuelve.
        if (aCentavos(totalCubierto) > aCentavos(totalSesion)) {
          await tx.pago.update({ where: { id: pagoId }, data: marcarAprobadoDeMas() })
          this.logger.warn(
            `procesarWebhookMercadoPago: MP aprobado por más que el total de la sesión (cobrado ${totalCubierto}, total ${totalSesion}); devolver la diferencia (${detalle})`,
          )
        }
        return true
      }

      // La sesión se cerró entre la lectura de arriba y el helper: el mismo caso.
      return marcarSesionCerrada()
    }, 'procesarWebhookMercadoPago')

    if (!sesionCerrada) return

    // Después del commit el cobro ya está registrado: si falla el aviso a las pantallas, no se lanza. Un 500 haría que
    // MP reintente una notificación ya aplicada.
    try {
      const sesion = await this.prisma.sesionMesa.findUnique({
        where: { id: pagoActual.sesionId },
        select: { mesa: { select: { id: true, numero: true } } },
      })
      if (sesion) {
        this.gateway.emitSesionCobrada(restauranteId, {
          sesionId: pagoActual.sesionId,
          mesaId: sesion.mesa.id,
          mesaNumero: sesion.mesa.numero,
        })
      }
    } catch (err) {
      this.logger.error(
        `procesarWebhookMercadoPago: el cobro quedó registrado pero no se pudo avisar a las pantallas ` +
          `(pagoId=${pagoId}, restauranteId=${restauranteId}, sesionId=${pagoActual.sesionId}, mensaje="${mensajeDelError(err)}")`,
      )
    }
  }
}
