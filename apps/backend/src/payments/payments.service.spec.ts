import { Test } from '@nestjs/testing'
import { BadRequestException, ConflictException, ForbiddenException, Logger, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { MENSAJE_ELEGIR_CAJA, MENSAJE_MP_NO_DISPONIBLE, MENSAJE_OPERACION_SIMULTANEA, MENSAJE_SIN_TURNO } from '../caja/conflictos'
import { MENSAJE_CAJA_NO_ABIERTA } from '../caja/movimientos.service'
import { PaymentsService } from './payments.service'
import { PrismaService } from '../prisma/prisma.service'
import { MenyuGateway } from '../gateway/menyu.gateway'
import { MercadoPagoProvider } from './providers/mercado-pago.provider'
import { AccesoService } from '../auth/supabase/acceso.service'
import { accesoDeTest, CUENTAS, MOZOS, MUNDO } from '../test/acceso-de-test'
import { MercadoPagoOAuthService } from './mercado-pago-oauth.service'
import { DivisionService } from '../comensales/division.service'
import {
  ESTADO_PAGO_APROBADO,
  ESTADO_PAGO_PENDIENTE,
  ESTADO_PAGO_CANCELADO,
} from '../common/estado-pago.constant'
import { MercadoPagoNoConectadoError } from './clasificar-error-del-webhook'
import {
  MOTIVO_REVISION_APROBADO_DE_MAS,
  MOTIVO_REVISION_APROBADO_SIN_TURNO,
  MOTIVO_REVISION_APROBADO_SOBRE_CANCELADO,
  MOTIVO_REVISION_APROBADO_SOBRE_SESION_CERRADA,
} from '../common/motivo-revision.constant'

// Mocks de PrismaService/DivisionService con el mismo patrón que sessions.service.spec.ts.
const mockPrisma = {
  sesionMesa: {
    findUnique: jest.fn(),
  },
  pago: {
    findUnique: jest.fn(),
    updateMany: jest.fn(),
  },
  $transaction: jest.fn(),
}

const mockGateway = {
  emitSesionCobrada: jest.fn(),
  emitMozoCalled: jest.fn(),
  emitQuierePagar: jest.fn(),
}

const mockMpProvider = { processWebhook: jest.fn(), createPreference: jest.fn() }
const mockMpOAuth = { getAccessTokenDecrypted: jest.fn() }

const mockDivision = {
  calcularTotalSesion: jest.fn(),
}

// Mock del cliente `tx` que reciben los callbacks de las transacciones.
function createTxMock() {
  return {
    pago: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    sesionMesa: { findUnique: jest.fn(), updateMany: jest.fn() },
    turnoCaja: { findMany: jest.fn(), findFirst: jest.fn() },
    mesa: { update: jest.fn() },
    llamadoMozo: { deleteMany: jest.fn(), create: jest.fn() },
  }
}

describe('PaymentsService', () => {
  let service: PaymentsService

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        PaymentsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: MenyuGateway, useValue: mockGateway },
        { provide: MercadoPagoProvider, useValue: mockMpProvider },
        { provide: MercadoPagoOAuthService, useValue: mockMpOAuth },
        { provide: DivisionService, useValue: mockDivision },
        { provide: AccesoService, useValue: accesoDeTest() },
      ],
    }).compile()

    service = module.get(PaymentsService)
    jest.clearAllMocks()
  })

  // ── solicitarEfectivo ────────────────────────────────────────────────

  describe('solicitarEfectivo', () => {
    let tx: ReturnType<typeof createTxMock>

    const SESION = {
      id: 'sesion-1',
      cerradaEn: null as Date | null,
      mesa: {
        id: 'mesa-1',
        numero: '5',
        restauranteId: 'rest-1',
        restaurante: { activo: true, marca: { activo: true } },
      },
    }

    const conRestaurante = (restaurante: { activo?: boolean; marca?: { activo: boolean } }) => ({
      ...SESION,
      mesa: { ...SESION.mesa, restaurante: { activo: true, marca: { activo: true }, ...restaurante } },
    })

    beforeEach(() => {
      tx = createTxMock()
      mockPrisma.$transaction.mockImplementation((fn: any) => fn(tx))
      tx.sesionMesa.findUnique.mockResolvedValue(SESION)
      tx.pago.findFirst.mockResolvedValue(null)
      tx.pago.findMany.mockResolvedValue([]) // pagos aprobados
      tx.pago.create.mockResolvedValue({ id: 'pago-ef' })
      tx.llamadoMozo.create.mockResolvedValue({ id: 'llamado-1' })
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
    })

    it('crea el efectivo si no hay uno pendiente: monto = saldo, aviso con el total de la sesión', async () => {
      mockDivision.calcularTotalSesion.mockResolvedValue(1500)
      tx.pago.findMany.mockResolvedValue([{ monto: 500 }]) // ya se cobraron 500

      const result = await service.solicitarEfectivo('sesion-1')

      expect(tx.pago.create).toHaveBeenCalledWith({
        data: { sesionId: 'sesion-1', monto: 1000, metodo: 'efectivo', estado: ESTADO_PAGO_PENDIENTE },
      })
      expect(mockDivision.calcularTotalSesion).toHaveBeenCalledTimes(1)
      expect(mockDivision.calcularTotalSesion).toHaveBeenCalledWith(tx, 'sesion-1')
      expect(mockGateway.emitMozoCalled).toHaveBeenCalled()
      expect(mockGateway.emitQuierePagar).toHaveBeenCalledWith(
        'rest-1',
        expect.objectContaining({ totalAcumulado: 1500 }), // total de la sesión, no el saldo
      )
      expect(result).toEqual({ pagoId: 'pago-ef', sesionId: 'sesion-1', estado: 'efectivo_solicitado' })
    })

    it('si ya hay un efectivo pendiente devuelve ese, sin crear ni avisar de nuevo', async () => {
      tx.pago.findFirst.mockResolvedValue({ id: 'pago-ef' })

      const result = await service.solicitarEfectivo('sesion-1')

      expect(tx.pago.create).not.toHaveBeenCalled()
      expect(tx.llamadoMozo.create).not.toHaveBeenCalled()
      expect(mockDivision.calcularTotalSesion).not.toHaveBeenCalled()
      expect(mockGateway.emitMozoCalled).not.toHaveBeenCalled()
      expect(mockGateway.emitQuierePagar).not.toHaveBeenCalled()
      expect(result).toEqual({ pagoId: 'pago-ef', sesionId: 'sesion-1', estado: 'efectivo_solicitado' })
    })

    it('la deduplicación solo mira efectivo pendiente: uno aprobado o cancelado no impide crear otro', async () => {
      // Con el filtro estado:'pendiente', la base no devuelve el aprobado/cancelado.
      await service.solicitarEfectivo('sesion-1')

      expect(tx.pago.findFirst).toHaveBeenCalledWith({
        where: { sesionId: 'sesion-1', metodo: 'efectivo', estado: ESTADO_PAGO_PENDIENTE },
      })
      expect(tx.pago.create).toHaveBeenCalled()
    })

    it('sesión cerrada → BadRequestException y no crea nada', async () => {
      tx.sesionMesa.findUnique.mockResolvedValue({ ...SESION, cerradaEn: new Date() })

      await expect(service.solicitarEfectivo('sesion-1')).rejects.toThrow(BadRequestException)

      expect(mockDivision.calcularTotalSesion).not.toHaveBeenCalled()
      expect(tx.pago.create).not.toHaveBeenCalled()
      expect(tx.llamadoMozo.create).not.toHaveBeenCalled()
      expect(mockGateway.emitMozoCalled).not.toHaveBeenCalled()
    })

    it('sesión cerrada CON un efectivo pendiente → BadRequestException, no devuelve ese pagoId', async () => {
      tx.sesionMesa.findUnique.mockResolvedValue({ ...SESION, cerradaEn: new Date() })
      tx.pago.findFirst.mockResolvedValue({ id: 'pago-ef' }) // pendiente que quedó de antes

      await expect(service.solicitarEfectivo('sesion-1')).rejects.toThrow('La sesión ya fue cerrada')

      expect(tx.pago.findFirst).not.toHaveBeenCalled() // la sesión se verifica antes de deduplicar
      expect(mockGateway.emitQuierePagar).not.toHaveBeenCalled()
    })

    it('sesión inexistente → NotFoundException', async () => {
      tx.sesionMesa.findUnique.mockResolvedValue(null)

      await expect(service.solicitarEfectivo('sesion-x')).rejects.toThrow(NotFoundException)

      expect(tx.pago.create).not.toHaveBeenCalled()
    })

    // El personal de un restaurante dado de baja recibe 403 al confirmar el efectivo: el pedido quedaba pendiente para
    // siempre, con un llamado que nadie podía atender (entrega 4.7 de docs/auth/specs/auth.md).
    describe('restaurante dado de baja', () => {
      it.each([
        ['el restaurante', { activo: false }],
        ['su marca', { marca: { activo: false } }],
        ['los dos', { activo: false, marca: { activo: false } }],
      ])('de baja %s → 403 "Este restaurante no está disponible", sin crear el pago ni el llamado', async (_quien, cambios) => {
        tx.sesionMesa.findUnique.mockResolvedValue(conRestaurante(cambios))

        await expect(service.solicitarEfectivo('sesion-1')).rejects.toThrow(
          new ForbiddenException('Este restaurante no está disponible'),
        )

        expect(tx.pago.findFirst).not.toHaveBeenCalled()
        expect(tx.pago.create).not.toHaveBeenCalled()
        expect(tx.llamadoMozo.create).not.toHaveBeenCalled()
        expect(mockGateway.emitMozoCalled).not.toHaveBeenCalled()
        expect(mockGateway.emitQuierePagar).not.toHaveBeenCalled()
      })

      it('tampoco devuelve un efectivo pendiente que quedó de antes de la baja', async () => {
        tx.sesionMesa.findUnique.mockResolvedValue(conRestaurante({ activo: false }))
        tx.pago.findFirst.mockResolvedValue({ id: 'pago-ef' })

        await expect(service.solicitarEfectivo('sesion-1')).rejects.toThrow(ForbiddenException)
      })
    })

    it('sesión ya pagada por completo → BadRequestException y no crea nada', async () => {
      tx.pago.findMany.mockResolvedValue([{ monto: 1000 }]) // aprobados = total

      await expect(service.solicitarEfectivo('sesion-1')).rejects.toThrow(
        'Esta sesión ya está completamente pagada',
      )

      expect(tx.pago.create).not.toHaveBeenCalled()
      expect(mockGateway.emitMozoCalled).not.toHaveBeenCalled()
    })
  })

  // ── crearPreferenciaMercadoPago ──────────────────────────────────────

  describe('crearPreferenciaMercadoPago', () => {
    let tx: ReturnType<typeof createTxMock>

    beforeEach(() => {
      tx = createTxMock()
      mockPrisma.$transaction.mockImplementation((fn: any) => fn(tx))
      mockPrisma.sesionMesa.findUnique.mockResolvedValue({ mesa: { restauranteId: 'rest-1' } })
      mockPrisma.pago.updateMany.mockResolvedValue({ count: 1 })
      mockMpOAuth.getAccessTokenDecrypted.mockResolvedValue('token')
      mockMpProvider.createPreference.mockResolvedValue({ id: 'pref-1', initPoint: 'https://mp.test/init' })
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
      tx.sesionMesa.findUnique.mockResolvedValue({ estado: 'activa' })
      tx.pago.findMany.mockResolvedValue([])
      tx.pago.updateMany.mockResolvedValue({ count: 0 })
      tx.pago.create.mockResolvedValue({ id: 'pago-nuevo' })
      // Por defecto hay un turno abierto con una caja (#358).
      tx.turnoCaja.findFirst.mockResolvedValue({ id: 'apertura-1' })
    })

    it('cancela los MP pendientes previos y crea una fila nueva con el saldo y external_reference = su id', async () => {
      tx.pago.findMany.mockResolvedValue([{ monto: 400 }]) // ya se cobraron 400

      const result = await service.crearPreferenciaMercadoPago('sesion-1')

      expect(tx.pago.updateMany).toHaveBeenCalledWith({
        where: { sesionId: 'sesion-1', metodo: 'mercadopago', estado: ESTADO_PAGO_PENDIENTE },
        data: { estado: ESTADO_PAGO_CANCELADO },
      })
      expect(tx.pago.create).toHaveBeenCalledWith({
        data: { sesionId: 'sesion-1', monto: 600, metodo: 'mercadopago', estado: ESTADO_PAGO_PENDIENTE },
      })
      // se cancela ANTES de crear la nueva
      expect(tx.pago.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
        tx.pago.create.mock.invocationCallOrder[0],
      )
      expect(mockMpProvider.createPreference).toHaveBeenCalledWith(
        expect.objectContaining({
          restauranteId: 'rest-1',
          sesionId: 'sesion-1',
          pagoId: 'pago-nuevo',
          externalReference: 'pago-nuevo',
          monto: 600,
          accessToken: 'token',
        }),
      )
      expect(result).toEqual({ initPoint: 'https://mp.test/init', preferenceId: 'pref-1' })
    })

    it('nunca reutiliza una fila existente', async () => {
      await service.crearPreferenciaMercadoPago('sesion-1')

      expect(tx.pago.update).not.toHaveBeenCalled()
      expect(tx.pago.findFirst).not.toHaveBeenCalled()
      expect(tx.pago.create).toHaveBeenCalledTimes(1)
    })

    it('si MP falla después de crear la fila, la cancela y propaga el error', async () => {
      mockMpProvider.createPreference.mockRejectedValue(new Error('MP caído'))

      await expect(service.crearPreferenciaMercadoPago('sesion-1')).rejects.toThrow('MP caído')

      expect(mockPrisma.pago.updateMany).toHaveBeenCalledWith({
        where: { id: 'pago-nuevo', estado: ESTADO_PAGO_PENDIENTE },
        data: { estado: ESTADO_PAGO_CANCELADO },
      })
    })

    it('si además falla la cancelación de compensación, el error que sale es el de MP', async () => {
      mockMpProvider.createPreference.mockRejectedValue(new Error('MP caído'))
      mockPrisma.pago.updateMany.mockRejectedValue(new Error('db caída'))

      await expect(service.crearPreferenciaMercadoPago('sesion-1')).rejects.toThrow('MP caído')
    })

    it('restaurante sin Mercado Pago conectado → no se crea ninguna fila', async () => {
      mockMpOAuth.getAccessTokenDecrypted.mockRejectedValue(new Error('sin conectar'))

      await expect(service.crearPreferenciaMercadoPago('sesion-1')).rejects.toThrow('sin conectar')

      expect(mockPrisma.$transaction).not.toHaveBeenCalled()
      expect(mockMpProvider.createPreference).not.toHaveBeenCalled()
    })

    it('sesión inexistente → NotFoundException, sin pedir el token', async () => {
      mockPrisma.sesionMesa.findUnique.mockResolvedValue(null)

      await expect(service.crearPreferenciaMercadoPago('sesion-x')).rejects.toThrow(NotFoundException)

      expect(mockMpOAuth.getAccessTokenDecrypted).not.toHaveBeenCalled()
      expect(mockPrisma.$transaction).not.toHaveBeenCalled()
    })

    it('sesión cerrada → 400, sin cancelar pendientes, sin crear pago y sin llamar a MP', async () => {
      tx.sesionMesa.findUnique.mockResolvedValue({ estado: 'cerrada' })

      const intento = service.crearPreferenciaMercadoPago('sesion-1')

      await expect(intento).rejects.toThrow(BadRequestException)
      await expect(intento).rejects.toThrow('La sesión ya fue cerrada')
      expect(tx.pago.updateMany).not.toHaveBeenCalled()
      expect(tx.pago.create).not.toHaveBeenCalled()
      expect(mockMpProvider.createPreference).not.toHaveBeenCalled()
    })

    it('sesión ya pagada → rechaza antes de cancelar nada', async () => {
      tx.pago.findMany.mockResolvedValue([{ monto: 1000 }]) // aprobados = total

      await expect(service.crearPreferenciaMercadoPago('sesion-1')).rejects.toThrow(
        'Esta sesión ya está completamente pagada',
      )

      expect(tx.pago.updateMany).not.toHaveBeenCalled()
      expect(tx.pago.create).not.toHaveBeenCalled()
      expect(mockMpProvider.createPreference).not.toHaveBeenCalled()
    })

    describe('la puerta del turno (#358)', () => {
      const orden = (fn: jest.Mock, vez = 0) => fn.mock.invocationCallOrder[vez]

      it('lee la caja con el tx, del restaurante de la sesión, después del saldo y antes de cancelar y crear', async () => {
        await service.crearPreferenciaMercadoPago('sesion-1')

        expect(tx.turnoCaja.findFirst).toHaveBeenCalledWith({
          where: { cerradoEn: null, turno: { restauranteId: 'rest-1', cerradoEn: null } },
          orderBy: [{ caja: { createdAt: 'asc' } }, { caja: { id: 'asc' } }],
          select: { id: true },
        })
        expect(orden(tx.pago.findMany)).toBeLessThan(orden(tx.turnoCaja.findFirst)) // los aprobados (el saldo)
        expect(orden(tx.turnoCaja.findFirst)).toBeLessThan(orden(tx.pago.updateMany))
        expect(orden(tx.turnoCaja.findFirst)).toBeLessThan(orden(tx.pago.create))
        // El pago pendiente no lleva caja: la pone el webhook al aprobarlo.
        expect(tx.pago.create).toHaveBeenCalledWith({
          data: { sesionId: 'sesion-1', monto: 1000, metodo: 'mercadopago', estado: ESTADO_PAGO_PENDIENTE },
        })
      })

      it('sin turno abierto: 400 con el mensaje para el comensal, sin cancelar ni crear nada y sin llamar a MP', async () => {
        tx.turnoCaja.findFirst.mockResolvedValue(null)

        await expect(service.crearPreferenciaMercadoPago('sesion-1')).rejects.toThrow(
          new BadRequestException(MENSAJE_MP_NO_DISPONIBLE),
        )

        expect(tx.pago.updateMany).not.toHaveBeenCalled()
        expect(tx.pago.create).not.toHaveBeenCalled()
        expect(mockMpProvider.createPreference).not.toHaveBeenCalled()
        expect(mockPrisma.pago.updateMany).not.toHaveBeenCalled() // tampoco la compensación
      })

      it('"ya está pagada" conserva su prioridad: no se lee la caja', async () => {
        tx.turnoCaja.findFirst.mockResolvedValue(null)
        tx.pago.findMany.mockResolvedValue([{ monto: 1000 }])

        await expect(service.crearPreferenciaMercadoPago('sesion-1')).rejects.toThrow(
          new BadRequestException('Esta sesión ya está completamente pagada'),
        )
        expect(tx.turnoCaja.findFirst).not.toHaveBeenCalled()
      })

      it('un P2034 que sobrevive al reintento de la fase 1: 409 genérico, sin llamar a MP', async () => {
        const p2034 = new Prisma.PrismaClientKnownRequestError('conflicto', { code: 'P2034', clientVersion: 'test' })
        mockPrisma.$transaction.mockRejectedValue(p2034)

        await expect(service.crearPreferenciaMercadoPago('sesion-1')).rejects.toThrow(
          new ConflictException(MENSAJE_OPERACION_SIMULTANEA),
        )
        expect(mockPrisma.$transaction).toHaveBeenCalledTimes(2)
        expect(mockMpProvider.createPreference).not.toHaveBeenCalled()
      })

      it('otro error de Prisma en la fase 1 pasa tal cual', async () => {
        const p2002 = new Prisma.PrismaClientKnownRequestError('único', { code: 'P2002', clientVersion: 'test' })
        mockPrisma.$transaction.mockRejectedValue(p2002)

        await expect(service.crearPreferenciaMercadoPago('sesion-1')).rejects.toBe(p2002)
      })
    })
  })

  // ── confirmarEfectivo ────────────────────────────────────────────────

  describe('confirmarEfectivo', () => {
    let tx: ReturnType<typeof createTxMock>

    // La aprobación es un updateMany condicionado al estado pendiente: con count 0, otro lo cobró antes.
    const APROBACION = { id: 'pago-ef', estado: ESTADO_PAGO_PENDIENTE }
    // El cierre (cerrarSesionDeMesa) es un updateMany condicionado a que la sesión siga activa.
    const CIERRE = { where: { id: 'sesion-1', estado: 'activa' }, data: { estado: 'cerrada', cerradaEn: expect.any(Date) } }
    const sesionNoActiva = new ConflictException('La sesión ya no está activa')
    // La única caja abierta del turno abierto (#358), como la lee cajaDelCobro.
    const UNA_CAJA_ABIERTA = { id: 'apertura-1', cajaId: 'caja-1' }

    beforeEach(() => {
      tx = createTxMock()
      mockPrisma.$transaction.mockImplementation((fn: any) => fn(tx))
      tx.sesionMesa.findUnique.mockResolvedValue({ estado: 'activa' })
      tx.sesionMesa.updateMany.mockResolvedValue({ count: 1 })
      tx.pago.updateMany.mockResolvedValue({ count: 1 })
      // Por defecto hay un turno abierto con una sola caja (#358): el cobro va ahí.
      tx.turnoCaja.findMany.mockResolvedValue([UNA_CAJA_ABIERTA])
      mockPrisma.pago.findUnique.mockResolvedValue({
        id: 'pago-ef',
        sesionId: 'sesion-1',
        metodo: 'efectivo',
        estado: 'pendiente',
        sesion: { mesaId: 'mesa-1', mesa: { restauranteId: MUNDO.REST_1 } },
      })
    })

    it('cierre por confirmarEfectivo: cancela los pagos pendientes restantes (p. ej. un MP)', async () => {
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
      tx.pago.findMany.mockResolvedValue([{ monto: 1000 }])

      const result = await service.confirmarEfectivo({ pagoId: 'pago-ef' }, CUENTAS.MOZO)

      expect(tx.pago.updateMany).toHaveBeenNthCalledWith(1, expect.objectContaining({ where: APROBACION }))
      expect(tx.sesionMesa.updateMany).toHaveBeenCalledWith(CIERRE)
      expect(tx.pago.updateMany).toHaveBeenNthCalledWith(2, {
        where: { sesionId: 'sesion-1', estado: ESTADO_PAGO_PENDIENTE }, // sin filtro de método
        data: { estado: ESTADO_PAGO_CANCELADO },
      })
      expect(tx.mesa.update).toHaveBeenCalledWith({ where: { id: 'mesa-1' }, data: { estado: 'libre' } })
      const orden = (fn: jest.Mock, vez = 0) => fn.mock.invocationCallOrder[vez]
      expect(orden(tx.sesionMesa.findUnique)).toBeLessThan(orden(tx.pago.updateMany, 0))
      expect(orden(tx.sesionMesa.updateMany)).toBeLessThan(orden(tx.pago.updateMany, 1))
      expect(result).toEqual({ sesionId: 'sesion-1', estado: 'cerrada' })
    })

    it('confirmarEfectivo que no cubre el total: no cancela nada ni cierra la sesión', async () => {
      mockDivision.calcularTotalSesion.mockResolvedValue(2000)
      tx.pago.findMany.mockResolvedValue([{ monto: 1000 }])

      const result = await service.confirmarEfectivo({ pagoId: 'pago-ef' }, CUENTAS.MOZO)

      expect(tx.pago.updateMany).toHaveBeenCalledTimes(1) // solo la aprobación
      expect(tx.sesionMesa.updateMany).not.toHaveBeenCalled()
      expect(tx.mesa.update).not.toHaveBeenCalled()
      expect(result).toEqual({ sesionId: 'sesion-1', estado: 'activa' })
    })

    it.each([
      ['cerrada', { estado: 'cerrada' }],
      ['inexistente', null],
    ])('sesión %s (leída dentro de la tx): 409 antes de aprobar, y el pago sigue pendiente', async (_caso, sesion) => {
      tx.sesionMesa.findUnique.mockResolvedValue(sesion)

      await expect(service.confirmarEfectivo({ pagoId: 'pago-ef' }, CUENTAS.MOZO)).rejects.toThrow(sesionNoActiva)

      expect(tx.sesionMesa.findUnique).toHaveBeenCalledWith({ where: { id: 'sesion-1' }, select: { estado: true } })
      expect(tx.pago.updateMany).not.toHaveBeenCalled()
      expect(tx.sesionMesa.updateMany).not.toHaveBeenCalled()
      expect(tx.mesa.update).not.toHaveBeenCalled()
    })

    it('si otro cierra la sesión después de la relectura (el helper da false): 409, que revierte la aprobación', async () => {
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
      tx.pago.findMany.mockResolvedValue([{ monto: 1000 }])
      tx.sesionMesa.updateMany.mockResolvedValue({ count: 0 })

      await expect(service.confirmarEfectivo({ pagoId: 'pago-ef' }, CUENTAS.MOZO)).rejects.toThrow(sesionNoActiva)

      expect(tx.pago.updateMany).toHaveBeenCalledTimes(1) // la aprobación, que se revierte con la tx; no se cancela nada
      expect(tx.mesa.update).not.toHaveBeenCalled()
    })

    describe('a nombre de quién queda (#356)', () => {
      beforeEach(() => {
        mockDivision.calcularTotalSesion.mockResolvedValue(2000)
        tx.pago.findMany.mockResolvedValue([{ monto: 1000 }])
      })

      it.each([
        ['ya aprobado (otro mozo lo cobró)', 'aprobado'],
        ['cancelado', 'cancelado'],
      ])('un pago %s no se vuelve a confirmar: 409 y no se le cambia el autor', async (_caso, estado) => {
        mockPrisma.pago.findUnique.mockResolvedValue({
          id: 'pago-ef',
          sesionId: 'sesion-1',
          metodo: 'efectivo',
          estado,
          sesion: { mesaId: 'mesa-1', mesa: { restauranteId: MUNDO.REST_1 } },
        })

        await expect(service.confirmarEfectivo({ pagoId: 'pago-ef' }, CUENTAS.MOZO)).rejects.toThrow(
          new ConflictException('Ese pago ya no está pendiente'),
        )
        expect(mockPrisma.$transaction).not.toHaveBeenCalled()
        expect(tx.pago.updateMany).not.toHaveBeenCalled()
      })

      it('si otro lo cobró entre la lectura y la escritura (o en el reintento de la transacción): 409 y la sesión no se toca', async () => {
        tx.pago.updateMany.mockResolvedValue({ count: 0 })

        await expect(service.confirmarEfectivo({ pagoId: 'pago-ef' }, CUENTAS.MOZO)).rejects.toThrow(
          new ConflictException('Ese pago ya no está pendiente'),
        )
        expect(tx.pago.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: APROBACION }))
        expect(tx.sesionMesa.updateMany).not.toHaveBeenCalled()
        expect(tx.mesa.update).not.toHaveBeenCalled()
      })

      it('el permiso va antes que el estado: el de otra marca recibe 403 aunque el pago ya esté cobrado', async () => {
        mockPrisma.pago.findUnique.mockResolvedValue({
          id: 'pago-ef',
          sesionId: 'sesion-1',
          metodo: 'efectivo',
          estado: 'aprobado',
          sesion: { mesaId: 'mesa-1', mesa: { restauranteId: MUNDO.REST_1 } },
        })

        await expect(service.confirmarEfectivo({ pagoId: 'pago-ef' }, CUENTAS.OWNER_B)).rejects.toThrow(ForbiddenException)
      })

      it('un MOZO lo confirma con su propio Mozo aunque mande el de otro', async () => {
        await service.confirmarEfectivo({ pagoId: 'pago-ef', mozoId: 'mozo-ajeno' }, CUENTAS.MOZO)

        expect(tx.pago.updateMany).toHaveBeenCalledWith({
          where: APROBACION,
          data: {
            estado: 'aprobado',
            fechaCobro: expect.any(Date),
            mozoId: MOZOS.DEL_MOZO.id,
            usuarioId: CUENTAS.MOZO.id,
            turnoCajaId: 'apertura-1',
            propina: new Prisma.Decimal(0),
          },
        })
      })

      it('el OWNER lo confirma a su nombre, sin mozo', async () => {
        await service.confirmarEfectivo({ pagoId: 'pago-ef' }, CUENTAS.OWNER_A)

        expect(tx.pago.updateMany).toHaveBeenCalledWith({
          where: APROBACION,
          data: expect.objectContaining({ mozoId: null, usuarioId: CUENTAS.OWNER_A.id }),
        })
      })

      it.each([
        ['ROOT (no es un bypass)', CUENTAS.ROOT],
        ['el OWNER de otra marca (antes no se chequeaba la pertenencia)', CUENTAS.OWNER_B],
        ['la COCINA', CUENTAS.COCINA],
      ])('%s no lo confirma (403) y no se abre la transacción', async (_caso, cuenta) => {
        await expect(service.confirmarEfectivo({ pagoId: 'pago-ef' }, cuenta)).rejects.toThrow(ForbiddenException)

        expect(mockPrisma.$transaction).not.toHaveBeenCalled()
      })

      it.each([
        ['no existe', null],
        ['no es en efectivo', { id: 'pago-mp', metodo: 'mercadopago', sesion: { mesaId: 'mesa-1', mesa: { restauranteId: MUNDO.REST_1 } } }],
      ])('un pago que %s: 404', async (_caso, fila) => {
        mockPrisma.pago.findUnique.mockResolvedValue(fila)

        await expect(service.confirmarEfectivo({ pagoId: 'pago-x' }, CUENTAS.MOZO)).rejects.toThrow(NotFoundException)
      })
    })

    describe('la caja del cobro (#358)', () => {
      const CAJA_2 = { id: 'apertura-2', cajaId: 'caja-2' }
      const orden = (fn: jest.Mock) => fn.mock.invocationCallOrder[0]
      const cubreElTotal = () => {
        mockDivision.calcularTotalSesion.mockResolvedValue(1000)
        tx.pago.findMany.mockResolvedValue([{ monto: 1000 }])
      }

      it('la caja se lee con el tx, del restaurante de la mesa, antes de aprobar, y queda en el pago con la propina', async () => {
        cubreElTotal()

        await service.confirmarEfectivo({ pagoId: 'pago-ef', propina: 99.99 }, CUENTAS.MOZO)

        expect(tx.turnoCaja.findMany).toHaveBeenCalledWith({
          where: { cerradoEn: null, turno: { restauranteId: MUNDO.REST_1, cerradoEn: null } },
          select: { id: true, cajaId: true },
        })
        expect(orden(tx.sesionMesa.findUnique)).toBeLessThan(orden(tx.turnoCaja.findMany))
        expect(orden(tx.turnoCaja.findMany)).toBeLessThan(orden(tx.pago.updateMany))
        expect(tx.pago.updateMany).toHaveBeenNthCalledWith(1, {
          where: APROBACION,
          data: expect.objectContaining({ turnoCajaId: 'apertura-1', propina: new Prisma.Decimal('99.99') }),
        })
      })

      it('sin turno abierto: 400 y el pago sigue pendiente', async () => {
        tx.turnoCaja.findMany.mockResolvedValue([])

        await expect(service.confirmarEfectivo({ pagoId: 'pago-ef' }, CUENTAS.MOZO)).rejects.toThrow(
          new BadRequestException(MENSAJE_SIN_TURNO),
        )
        expect(tx.pago.updateMany).not.toHaveBeenCalled()
        expect(tx.sesionMesa.updateMany).not.toHaveBeenCalled()
      })

      it('"sesión no activa" conserva su prioridad: no se lee la caja', async () => {
        tx.sesionMesa.findUnique.mockResolvedValue({ estado: 'cerrada' })
        tx.turnoCaja.findMany.mockResolvedValue([])

        await expect(service.confirmarEfectivo({ pagoId: 'pago-ef' }, CUENTAS.MOZO)).rejects.toThrow(sesionNoActiva)
        expect(tx.turnoCaja.findMany).not.toHaveBeenCalled()
      })

      it('dos cajas: sin cajaId 400 sin aprobar; con cajaId va a la indicada', async () => {
        tx.turnoCaja.findMany.mockResolvedValue([UNA_CAJA_ABIERTA, CAJA_2])
        cubreElTotal()

        await expect(service.confirmarEfectivo({ pagoId: 'pago-ef' }, CUENTAS.MOZO)).rejects.toThrow(
          new BadRequestException(MENSAJE_ELEGIR_CAJA),
        )
        expect(tx.pago.updateMany).not.toHaveBeenCalled()

        await service.confirmarEfectivo({ pagoId: 'pago-ef', cajaId: 'caja-2' }, CUENTAS.MOZO)
        expect(tx.pago.updateMany).toHaveBeenNthCalledWith(1, {
          where: APROBACION,
          data: expect.objectContaining({ turnoCajaId: 'apertura-2' }),
        })
      })

      it('un cajaId que no está abierto en el turno: 400 sin aprobar', async () => {
        await expect(service.confirmarEfectivo({ pagoId: 'pago-ef', cajaId: 'caja-ajena' }, CUENTAS.MOZO)).rejects.toThrow(
          new BadRequestException(MENSAJE_CAJA_NO_ABIERTA),
        )
        expect(tx.pago.updateMany).not.toHaveBeenCalled()
      })

      it('cajaId: null y propina: null cuentan como ausentes: la única caja y propina 0', async () => {
        cubreElTotal()

        await service.confirmarEfectivo({ pagoId: 'pago-ef', cajaId: null, propina: null }, CUENTAS.MOZO)

        expect(tx.pago.updateMany).toHaveBeenNthCalledWith(1, {
          where: APROBACION,
          data: expect.objectContaining({ turnoCajaId: 'apertura-1', propina: new Prisma.Decimal(0) }),
        })
      })

      it('un P2034 que sobrevive al reintento: 409 genérico', async () => {
        const p2034 = new Prisma.PrismaClientKnownRequestError('conflicto', { code: 'P2034', clientVersion: 'test' })
        mockPrisma.$transaction.mockRejectedValue(p2034)

        await expect(service.confirmarEfectivo({ pagoId: 'pago-ef' }, CUENTAS.MOZO)).rejects.toThrow(
          new ConflictException(MENSAJE_OPERACION_SIMULTANEA),
        )
        expect(mockPrisma.$transaction).toHaveBeenCalledTimes(2)
      })

      it('otro error de Prisma pasa tal cual', async () => {
        const p2002 = new Prisma.PrismaClientKnownRequestError('único', { code: 'P2002', clientVersion: 'test' })
        mockPrisma.$transaction.mockRejectedValue(p2002)

        await expect(service.confirmarEfectivo({ pagoId: 'pago-ef' }, CUENTAS.MOZO)).rejects.toBe(p2002)
      })
    })
  })

  // ── procesarWebhookMercadoPago ───────────────────────────────────────

  describe('procesarWebhookMercadoPago', () => {
    const PAGO_ID = 'pago-1'

    let tx: ReturnType<typeof createTxMock>
    let warnSpy: jest.SpyInstance

    beforeEach(() => {
      warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation()
      tx = createTxMock()
      mockPrisma.$transaction.mockImplementation((fn: any) => fn(tx))
      tx.sesionMesa.updateMany.mockResolvedValue({ count: 1 })
      tx.sesionMesa.findUnique.mockResolvedValue({ estado: 'activa' })
      mockMpOAuth.getAccessTokenDecrypted.mockResolvedValue('token')
      // Por defecto hay un turno abierto con una caja (#358): la aprobación va ahí.
      tx.turnoCaja.findFirst.mockResolvedValue({ id: 'apertura-1' })
    })

    afterEach(() => {
      warnSpy.mockRestore()
    })

    /** Los updates del pago que llevan una marca de revisión. */
    const marcas = () => tx.pago.update.mock.calls.map(([arg]) => arg).filter((arg) => 'requiereRevision' in arg.data)

    // `estado` es lo que ve la lectura de afuera de la transacción; `estadoEnTx` lo que ve
    // la lectura de adentro (distinto cuando alguien lo cambió en el medio).
    // `enTx` es lo demás que ve la lectura de adentro: la referencia y si ya tiene una marca de revisión.
    function pagoEnBase(
      estado: string,
      metodo = 'mercadopago',
      estadoEnTx = estado,
      enTx: { referenciaExterna?: string | null; requiereRevision?: boolean } = {},
    ) {
      mockPrisma.pago.findUnique.mockResolvedValue({
        id: PAGO_ID,
        sesionId: 'sesion-1',
        metodo,
        estado,
        referenciaExterna: null,
        sesion: { mesaId: 'mesa-1', mesa: { restauranteId: 'rest-1' } },
      })
      tx.pago.findUnique.mockResolvedValue({ estado: estadoEnTx, referenciaExterna: null, requiereRevision: false, ...enTx })
    }

    function webhook(status: string, externalReference = PAGO_ID) {
      mockMpProvider.processWebhook.mockResolvedValue({
        externalId: 'mo-123',
        status,
        externalReference,
      })
      return service.procesarWebhookMercadoPago('rest-1', PAGO_ID, {})
    }

    it('pendiente → aprobado (camino feliz): actualiza, cierra la sesión y emite el evento', async () => {
      pagoEnBase('pendiente')
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
      tx.pago.findMany.mockResolvedValue([{ monto: 1000 }])
      mockPrisma.sesionMesa.findUnique.mockResolvedValue({ mesa: { id: 'mesa-1', numero: '5' } })

      await webhook('APROBADO')

      expect(tx.pago.update).toHaveBeenCalledWith({
        where: { id: PAGO_ID },
        data: expect.objectContaining({ estado: ESTADO_PAGO_APROBADO, referenciaExterna: 'mo-123' }),
      })
      expect(tx.sesionMesa.updateMany).toHaveBeenCalledWith({
        where: { id: 'sesion-1', estado: 'activa' },
        data: { estado: 'cerrada', cerradaEn: expect.any(Date) },
      })
      expect(tx.mesa.update).toHaveBeenCalledWith({ where: { id: 'mesa-1' }, data: { estado: 'libre' } })
      expect(mockGateway.emitSesionCobrada).toHaveBeenCalledWith('rest-1', {
        sesionId: 'sesion-1',
        mesaId: 'mesa-1',
        mesaNumero: '5',
      })
      expect(warnSpy).not.toHaveBeenCalled()
    })

    it('dos pagos aprobados de 2.10 y 1500.10 cubren una sesión de 1502.20: la cierra', async () => {
      pagoEnBase('pendiente')
      mockDivision.calcularTotalSesion.mockResolvedValue(1502.2)
      tx.pago.findMany.mockResolvedValue([{ monto: 2.1 }, { monto: 1500.1 }])
      mockPrisma.sesionMesa.findUnique.mockResolvedValue({ mesa: { id: 'mesa-1', numero: '5' } })

      await webhook('APROBADO')

      expect(tx.sesionMesa.updateMany).toHaveBeenCalledWith({
        where: { id: 'sesion-1', estado: 'activa' },
        data: { estado: 'cerrada', cerradaEn: expect.any(Date) },
      })
      expect(mockGateway.emitSesionCobrada).toHaveBeenCalled()
    })

    it('rechazado → aprobado se aplica (reintento legítimo del comensal)', async () => {
      pagoEnBase('rechazado')
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
      tx.pago.findMany.mockResolvedValue([{ monto: 1000 }])
      mockPrisma.sesionMesa.findUnique.mockResolvedValue({ mesa: { id: 'mesa-1', numero: '5' } })

      await webhook('APROBADO')

      expect(tx.pago.update).toHaveBeenCalledWith({
        where: { id: PAGO_ID },
        data: expect.objectContaining({ estado: ESTADO_PAGO_APROBADO, referenciaExterna: 'mo-123' }),
      })
      expect(warnSpy).not.toHaveBeenCalled()
    })

    it('cierre por webhook: cancela los pagos pendientes restantes de la sesión (p. ej. un efectivo)', async () => {
      pagoEnBase('pendiente')
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
      tx.pago.findMany.mockResolvedValue([{ monto: 1000 }])
      mockPrisma.sesionMesa.findUnique.mockResolvedValue({ mesa: { id: 'mesa-1', numero: '5' } })

      await webhook('APROBADO')

      expect(tx.pago.updateMany).toHaveBeenCalledWith({
        where: { sesionId: 'sesion-1', estado: ESTADO_PAGO_PENDIENTE }, // sin filtro de método
        data: { estado: ESTADO_PAGO_CANCELADO },
      })
      const orden = (fn: jest.Mock) => fn.mock.invocationCallOrder[0]
      expect(orden(tx.pago.update)).toBeLessThan(orden(tx.sesionMesa.updateMany))
      expect(orden(tx.sesionMesa.updateMany)).toBeLessThan(orden(tx.pago.updateMany))
    })

    it('webhook que no cubre el total: no cancela nada ni cierra la sesión', async () => {
      pagoEnBase('pendiente')
      mockDivision.calcularTotalSesion.mockResolvedValue(2000)
      tx.pago.findMany.mockResolvedValue([{ monto: 1000 }])

      await webhook('APROBADO')

      expect(tx.pago.updateMany).not.toHaveBeenCalled()
      expect(tx.sesionMesa.updateMany).not.toHaveBeenCalled()
    })

    it('aprobado y la sesión se cierra entre la lectura y el helper (helper false): queda aprobado y marcado, sin tocar la mesa ni emitir', async () => {
      pagoEnBase('pendiente')
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
      tx.pago.findMany.mockResolvedValue([{ monto: 1000 }])
      tx.sesionMesa.updateMany.mockResolvedValue({ count: 0 }) // la cerraron a mano o la cobró el mozo

      await expect(webhook('APROBADO')).resolves.toBeUndefined()

      expect(tx.pago.update).toHaveBeenCalledWith({
        where: { id: PAGO_ID },
        data: expect.objectContaining({ estado: ESTADO_PAGO_APROBADO }),
      })
      expect(marcas()).toEqual([
        { where: { id: PAGO_ID }, data: { requiereRevision: true, motivoRevision: MOTIVO_REVISION_APROBADO_SOBRE_SESION_CERRADA } },
      ])
      expect(tx.pago.updateMany).not.toHaveBeenCalled()
      expect(tx.mesa.update).not.toHaveBeenCalled()
      expect(mockGateway.emitSesionCobrada).not.toHaveBeenCalled()
      expect(warnSpy).toHaveBeenCalledTimes(1)
      const mensaje = String(warnSpy.mock.calls[0][0])
      expect(mensaje).toContain('MP aprobado sobre una sesión ya cerrada; revisar')
      expect(mensaje).toContain('sesionId=sesion-1, pagoId=pago-1, restauranteId=rest-1, merchantOrderId=mo-123')
    })

    it('aprobado sobre cancelado con la mesa ya cerrada → no revive, lo marca y deja warning de devolución manual', async () => {
      pagoEnBase('cancelado')
      tx.sesionMesa.findUnique.mockResolvedValue({ estado: 'cerrada' })

      await webhook('APROBADO')

      expect(tx.pago.update).toHaveBeenCalledTimes(1)
      expect(marcas()).toEqual([
        {
          where: { id: PAGO_ID },
          data: { requiereRevision: true, motivoRevision: MOTIVO_REVISION_APROBADO_SOBRE_CANCELADO, referenciaExterna: 'mo-123' },
        },
      ])
      expect(tx.sesionMesa.updateMany).not.toHaveBeenCalled()
      expect(mockGateway.emitSesionCobrada).not.toHaveBeenCalled()
      const mensaje = String(warnSpy.mock.calls[0][0])
      expect(mensaje).toContain('devolución manual pendiente')
      expect(mensaje).toContain('sesionId=sesion-1, pagoId=pago-1, restauranteId=rest-1, merchantOrderId=mo-123')
    })

    it('pendiente sobre aprobado → no degrada, deja warning de transición ignorada', async () => {
      pagoEnBase('aprobado')

      await webhook('PENDIENTE')

      expect(tx.pago.update).not.toHaveBeenCalled()
      expect(String(warnSpy.mock.calls[0][0])).toContain('transición ignorada aprobado → pendiente')
    })

    it('pendiente sobre cancelado → sigue cancelado, deja warning de transición ignorada', async () => {
      pagoEnBase('cancelado')

      await webhook('PENDIENTE')

      expect(tx.pago.update).not.toHaveBeenCalled()
      expect(String(warnSpy.mock.calls[0][0])).toContain('transición ignorada cancelado → pendiente')
    })

    it('aprobado sobre aprobado → no-op silencioso (sin escritura y sin warning)', async () => {
      pagoEnBase('aprobado')

      await webhook('APROBADO')

      expect(tx.pago.update).not.toHaveBeenCalled()
      expect(warnSpy).not.toHaveBeenCalled()
    })

    describe('B-17: MP aprobado sobre un pago cancelado con la mesa todavía abierta', () => {
      it('dos preferencias en la misma sesión y se paga la primera: la revive, cierra la sesión y cancela la segunda', async () => {
        pagoEnBase('cancelado') // la primera, cancelada al crear la segunda
        mockDivision.calcularTotalSesion.mockResolvedValue(1000)
        tx.pago.findMany.mockResolvedValue([{ monto: 1000 }])
        mockPrisma.sesionMesa.findUnique.mockResolvedValue({ mesa: { id: 'mesa-1', numero: '5' } })

        await webhook('APROBADO')

        expect(tx.pago.update).toHaveBeenCalledWith({
          where: { id: PAGO_ID },
          data: expect.objectContaining({ estado: ESTADO_PAGO_APROBADO, referenciaExterna: 'mo-123', turnoCajaId: 'apertura-1' }),
        })
        expect(marcas()).toEqual([])
        expect(tx.sesionMesa.updateMany).toHaveBeenCalledWith({
          where: { id: 'sesion-1', estado: 'activa' },
          data: { estado: 'cerrada', cerradaEn: expect.any(Date) },
        })
        // el helper cancela lo que siga pendiente: la segunda preferencia
        expect(tx.pago.updateMany).toHaveBeenCalledWith({
          where: { sesionId: 'sesion-1', estado: ESTADO_PAGO_PENDIENTE },
          data: { estado: ESTADO_PAGO_CANCELADO },
        })
        expect(mockGateway.emitSesionCobrada).toHaveBeenCalledTimes(1)
      })

      it('cancelado + mesa cerrada + MP aprobado: igual que antes, sigue cancelado y marcado "aprobado-sobre-cancelado"', async () => {
        pagoEnBase('cancelado')
        tx.sesionMesa.findUnique.mockResolvedValue({ estado: 'cerrada' })

        await webhook('APROBADO')

        expect(tx.pago.update).toHaveBeenCalledTimes(1)
        expect(tx.pago.update).toHaveBeenCalledWith({
          where: { id: PAGO_ID },
          data: { requiereRevision: true, motivoRevision: MOTIVO_REVISION_APROBADO_SOBRE_CANCELADO, referenciaExterna: 'mo-123' },
        })
        expect(tx.sesionMesa.updateMany).not.toHaveBeenCalled()
        expect(mockGateway.emitSesionCobrada).not.toHaveBeenCalled()
      })

      it('cancelado y ya marcado por una notificación anterior, con la mesa abierta: no se revive', async () => {
        pagoEnBase('cancelado', 'mercadopago', 'cancelado', { requiereRevision: true, referenciaExterna: 'mo-viejo' })

        await webhook('APROBADO')

        expect(tx.pago.update.mock.calls.map(([arg]) => arg.data)).not.toContainEqual(
          expect.objectContaining({ estado: ESTADO_PAGO_APROBADO }),
        )
        expect(tx.sesionMesa.updateMany).not.toHaveBeenCalled()
        expect(tx.turnoCaja.findFirst).not.toHaveBeenCalled()
        expect(mockGateway.emitSesionCobrada).not.toHaveBeenCalled()
      })

      it('revivido que cobra de más: aprobado, marcado "aprobado-de-mas" y sesión cerrada', async () => {
        pagoEnBase('cancelado')
        mockDivision.calcularTotalSesion.mockResolvedValue(1000)
        tx.pago.findMany.mockResolvedValue([{ monto: 1200 }])
        mockPrisma.sesionMesa.findUnique.mockResolvedValue({ mesa: { id: 'mesa-1', numero: '5' } })

        await webhook('APROBADO')

        const updates = tx.pago.update.mock.calls.map(([arg]) => arg)
        expect(updates).toEqual([
          { where: { id: PAGO_ID }, data: expect.objectContaining({ estado: ESTADO_PAGO_APROBADO }) },
          { where: { id: PAGO_ID }, data: { requiereRevision: true, motivoRevision: MOTIVO_REVISION_APROBADO_DE_MAS } },
        ])
        expect(tx.sesionMesa.updateMany).toHaveBeenCalled()
        expect(mockGateway.emitSesionCobrada).toHaveBeenCalledTimes(1)
      })
    })

    it('carrera: la lectura de afuera ve pendiente pero adentro de la tx ya está cancelado → no revive, solo lo marca', async () => {
      pagoEnBase('pendiente', 'mercadopago', 'cancelado') // el mozo cobró la mesa en el medio
      tx.sesionMesa.findUnique.mockResolvedValue({ estado: 'cerrada' })

      await webhook('APROBADO')

      expect(tx.pago.update).toHaveBeenCalledTimes(1)
      expect(tx.pago.update.mock.calls[0][0].data).not.toHaveProperty('estado')
      expect(marcas()).toHaveLength(1)
      expect(tx.sesionMesa.updateMany).not.toHaveBeenCalled()
      expect(mockGateway.emitSesionCobrada).not.toHaveBeenCalled()
      expect(String(warnSpy.mock.calls[0][0])).toContain('devolución manual pendiente')
    })

    describe('marcas de revisión (requiereRevision y motivoRevision)', () => {
      describe('(a) MP aprueba un pago ya cancelado', () => {
        it('con referenciaExterna vacía: marca y guarda la orden de MP en el mismo update, sin cambiar el estado', async () => {
          // Arrange
          pagoEnBase('cancelado', 'mercadopago', 'cancelado', { referenciaExterna: null })
          tx.sesionMesa.findUnique.mockResolvedValue({ estado: 'cerrada' })

          // Act
          await webhook('APROBADO')

          // Assert
          expect(tx.pago.update).toHaveBeenCalledTimes(1)
          expect(tx.pago.update).toHaveBeenCalledWith({
            where: { id: PAGO_ID },
            data: { requiereRevision: true, motivoRevision: MOTIVO_REVISION_APROBADO_SOBRE_CANCELADO, referenciaExterna: 'mo-123' },
          })
          expect(mockGateway.emitSesionCobrada).not.toHaveBeenCalled()
        })

        it('con una referenciaExterna existente: marca y no la pisa', async () => {
          // Arrange
          pagoEnBase('cancelado', 'mercadopago', 'cancelado', { referenciaExterna: 'mo-viejo' })
          tx.sesionMesa.findUnique.mockResolvedValue({ estado: 'cerrada' })

          // Act
          await webhook('APROBADO')

          // Assert
          expect(tx.pago.update).toHaveBeenCalledTimes(1)
          expect(tx.pago.update).toHaveBeenCalledWith({
            where: { id: PAGO_ID },
            data: { requiereRevision: true, motivoRevision: MOTIVO_REVISION_APROBADO_SOBRE_CANCELADO },
          })
        })

        it('repetida sobre un pago ya marcado y con referencia: no hay nada nuevo, cero updates y el warn igual', async () => {
          // Arrange
          pagoEnBase('cancelado', 'mercadopago', 'cancelado', { requiereRevision: true, referenciaExterna: 'mo-123' })

          // Act
          await webhook('APROBADO')

          // Assert
          expect(tx.pago.update).not.toHaveBeenCalled()
          expect(warnSpy).toHaveBeenCalledTimes(1)
          expect(String(warnSpy.mock.calls[0][0])).toContain('devolución manual pendiente')
        })

        it('un pendiente o rechazado sobre cancelado no marca (solo la plata que entró)', async () => {
          // Arrange
          pagoEnBase('cancelado')

          // Act
          await webhook('PENDIENTE')
          await webhook('RECHAZADO')

          // Assert
          expect(tx.pago.update).not.toHaveBeenCalled()
        })
      })

      describe('(b) MP aprueba un pago de una sesión ya cerrada', () => {
        it.each([
          ['cubriendo el total', 1000],
          ['sin cubrir el total', 5000],
        ])('%s: lo aprueba, lo marca y vuelve sin calcular totales ni llamar al helper', async (_caso, total) => {
          // Arrange
          pagoEnBase('pendiente')
          tx.sesionMesa.findUnique.mockResolvedValue({ estado: 'cerrada' })
          mockDivision.calcularTotalSesion.mockResolvedValue(total)
          tx.pago.findMany.mockResolvedValue([{ monto: 1000 }])

          // Act
          await expect(webhook('APROBADO')).resolves.toBeUndefined()

          // Assert
          expect(tx.pago.update.mock.calls.map(([arg]) => arg)).toEqual([
            { where: { id: PAGO_ID }, data: expect.objectContaining({ estado: ESTADO_PAGO_APROBADO, referenciaExterna: 'mo-123' }) },
            { where: { id: PAGO_ID }, data: { requiereRevision: true, motivoRevision: MOTIVO_REVISION_APROBADO_SOBRE_SESION_CERRADA } },
          ])
          expect(tx.sesionMesa.findUnique).toHaveBeenCalledWith({ where: { id: 'sesion-1' }, select: { estado: true } })
          expect(mockDivision.calcularTotalSesion).not.toHaveBeenCalled()
          expect(tx.pago.findMany).not.toHaveBeenCalled()
          expect(tx.sesionMesa.updateMany).not.toHaveBeenCalled() // el helper no corre
          expect(tx.mesa.update).not.toHaveBeenCalled()
          expect(mockGateway.emitSesionCobrada).not.toHaveBeenCalled()
          expect(String(warnSpy.mock.calls[0][0])).toContain('MP aprobado sobre una sesión ya cerrada; revisar')
        })

        it('la sesión se lee después de aprobar, dentro de la misma transacción', async () => {
          // Arrange
          pagoEnBase('pendiente')
          tx.sesionMesa.findUnique.mockResolvedValue({ estado: 'cerrada' })

          // Act
          await webhook('APROBADO')

          // Assert
          expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1)
          const orden = (fn: jest.Mock, i = 0) => fn.mock.invocationCallOrder[i]
          expect(orden(tx.pago.update, 0)).toBeLessThan(orden(tx.sesionMesa.findUnique))
          expect(orden(tx.sesionMesa.findUnique)).toBeLessThan(orden(tx.pago.update, 1))
        })

        it('un pendiente sobre una sesión cerrada no marca: no entró plata', async () => {
          // Arrange
          pagoEnBase('pendiente')
          tx.sesionMesa.findUnique.mockResolvedValue({ estado: 'cerrada' })

          // Act
          await webhook('EN_PROCESO')

          // Assert
          expect(marcas()).toEqual([])
        })
      })

      it.each([
        // En (a) sin referencia, para que haya algo que escribir (con referencia no hay update: ver el test de la repetida)
        ['(a) sobre cancelado', 'cancelado', null, { requiereRevision: true, referenciaExterna: 'mo-123' }],
        ['(b) sobre sesión cerrada', 'pendiente', 'mo-viejo', { requiereRevision: true }],
      ])('%s: si ya tenía una marca, no pisa el motivo (queda el primero)', async (_caso, estado, referenciaExterna, data) => {
        // Arrange: ya marcado antes
        pagoEnBase(estado, 'mercadopago', estado, { requiereRevision: true, referenciaExterna })
        tx.sesionMesa.findUnique.mockResolvedValue({ estado: 'cerrada' })

        // Act
        await webhook('APROBADO')

        // Assert
        const conMarca = marcas()
        expect(conMarca).toHaveLength(1)
        expect(conMarca[0].data).toEqual(data)
        expect(conMarca[0].data).not.toHaveProperty('motivoRevision')
      })

      it('una notificación repetida sobre un pago ya aprobado y sin marca no marca nada, aunque la sesión esté cerrada', async () => {
        // Arrange: lo aprobó una notificación anterior, que cerró la sesión
        pagoEnBase('aprobado', 'mercadopago', 'aprobado', { referenciaExterna: 'mo-otro' })
        tx.sesionMesa.findUnique.mockResolvedValue({ estado: 'cerrada' })

        // Act
        await webhook('APROBADO')

        // Assert
        expect(tx.pago.update).not.toHaveBeenCalled()
        expect(tx.sesionMesa.findUnique).not.toHaveBeenCalled()
        expect(warnSpy).not.toHaveBeenCalled()
      })

      describe('con la sesión activa nada cambia: ni marca ni lo que devuelve para el emit', () => {
        it('cubre el total: cierra la sesión y emite, sin marca', async () => {
          // Arrange
          pagoEnBase('pendiente')
          mockDivision.calcularTotalSesion.mockResolvedValue(1000)
          tx.pago.findMany.mockResolvedValue([{ monto: 1000 }])
          mockPrisma.sesionMesa.findUnique.mockResolvedValue({ mesa: { id: 'mesa-1', numero: '5' } })

          // Act
          await webhook('APROBADO')

          // Assert
          expect(marcas()).toEqual([])
          expect(tx.sesionMesa.updateMany).toHaveBeenCalled()
          expect(mockGateway.emitSesionCobrada).toHaveBeenCalledTimes(1)
          expect(warnSpy).not.toHaveBeenCalled()
        })

        it('no cubre el total: no cierra ni emite, y tampoco marca', async () => {
          // Arrange
          pagoEnBase('pendiente')
          mockDivision.calcularTotalSesion.mockResolvedValue(5000)
          tx.pago.findMany.mockResolvedValue([{ monto: 1000 }])

          // Act
          await webhook('APROBADO')

          // Assert
          expect(marcas()).toEqual([])
          expect(tx.sesionMesa.updateMany).not.toHaveBeenCalled()
          expect(mockGateway.emitSesionCobrada).not.toHaveBeenCalled()
        })
      })
    })

    it('externalReference distinto del pagoId → no escribe', async () => {
      pagoEnBase('pendiente')

      await webhook('APROBADO', 'otro-pago')

      expect(mockPrisma.$transaction).not.toHaveBeenCalled()
      expect(tx.pago.update).not.toHaveBeenCalled()
      expect(String(warnSpy.mock.calls[0][0])).toContain('no coincide con pagoId pago-1')
    })

    it('el pago no es de Mercado Pago → no escribe ni le consulta a MP', async () => {
      pagoEnBase('pendiente', 'efectivo')

      await webhook('APROBADO')

      expect(mockMpOAuth.getAccessTokenDecrypted).not.toHaveBeenCalled()
      expect(mockMpProvider.processWebhook).not.toHaveBeenCalled()
      expect(mockPrisma.$transaction).not.toHaveBeenCalled()
      expect(tx.pago.update).not.toHaveBeenCalled()
      expect(String(warnSpy.mock.calls[0][0])).toContain('no es de Mercado Pago')
    })

    it('el pago es de otro restaurante que el de la URL → no procesable, sin pedir el token ni consultar a MP', async () => {
      // Arrange
      pagoEnBase('pendiente')

      mockMpProvider.processWebhook.mockResolvedValue({ externalId: 'mo-123', status: 'APROBADO', externalReference: PAGO_ID })

      // Act
      const resultado = await service.procesarWebhookMercadoPago('rest-otro', PAGO_ID, {})

      // Assert
      expect(resultado).toBeUndefined()
      expect(mockMpOAuth.getAccessTokenDecrypted).not.toHaveBeenCalled()
      expect(mockMpProvider.processWebhook).not.toHaveBeenCalled()
      expect(mockPrisma.$transaction).not.toHaveBeenCalled()
      expect(warnSpy).toHaveBeenCalledTimes(1)
      expect(String(warnSpy.mock.calls[0][0])).toContain('el pago pago-1 no es del restaurante rest-otro de la URL')
    })

    it('el restaurante no tiene MP conectado → MercadoPagoNoConectadoError (500 en el controller), sin escribir', async () => {
      // Arrange
      pagoEnBase('pendiente')
      mockMpOAuth.getAccessTokenDecrypted.mockRejectedValue(
        new BadRequestException('Este restaurante no tiene Mercado Pago conectado'),
      )

      // Act
      const resultado = webhook('APROBADO')

      // Assert
      await expect(resultado).rejects.toBeInstanceOf(MercadoPagoNoConectadoError)
      expect(mockMpProvider.processWebhook).not.toHaveBeenCalled()
      expect(mockPrisma.$transaction).not.toHaveBeenCalled()
    })

    it('otro error al leer el token (p. ej. la base) pasa tal cual para que lo clasifique el controller', async () => {
      // Arrange
      pagoEnBase('pendiente')
      const caida = new Error('db caída')
      mockMpOAuth.getAccessTokenDecrypted.mockRejectedValue(caida)

      // Act
      const resultado = webhook('APROBADO')

      // Assert
      await expect(resultado).rejects.toBe(caida)
    })

    it('un error de MP pasa tal cual (lo clasifica el controller) y no se escribe nada', async () => {
      // Arrange
      pagoEnBase('pendiente')
      const deMp = { message: 'internal error', status: 503 }
      mockMpProvider.processWebhook.mockRejectedValue(deMp)

      // Act
      const resultado = service.procesarWebhookMercadoPago('rest-1', PAGO_ID, {})

      // Assert
      await expect(resultado).rejects.toBe(deMp)
      expect(mockPrisma.$transaction).not.toHaveBeenCalled()
    })

    describe('después del commit, nada lanza (un 500 haría que MP reintente un cobro ya aplicado)', () => {
      let errorSpy: jest.SpyInstance

      beforeEach(() => {
        errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation()
        pagoEnBase('pendiente')
        mockDivision.calcularTotalSesion.mockResolvedValue(1000)
        tx.pago.findMany.mockResolvedValue([{ monto: 1000 }])
      })

      afterEach(() => errorSpy.mockRestore())

      it('si falla el emit: el cobro queda registrado, no lanza y deja un logger.error', async () => {
        // Arrange
        mockPrisma.sesionMesa.findUnique.mockResolvedValue({ mesa: { id: 'mesa-1', numero: '5' } })
        mockGateway.emitSesionCobrada.mockImplementationOnce(() => {
          throw new Error('socket caído')
        })

        // Act
        const resultado = webhook('APROBADO')

        // Assert
        await expect(resultado).resolves.toBeUndefined()
        expect(tx.pago.update).toHaveBeenCalled()
        expect(tx.sesionMesa.updateMany).toHaveBeenCalled()
        expect(errorSpy).toHaveBeenCalledTimes(1)
        const mensaje = String(errorSpy.mock.calls[0][0])
        expect(mensaje).toContain('el cobro quedó registrado pero no se pudo avisar a las pantallas')
        expect(mensaje).toContain('pagoId=pago-1, restauranteId=rest-1, sesionId=sesion-1, mensaje="socket caído"')
      })

      it('si falla la lectura de la mesa para el aviso: tampoco lanza', async () => {
        // Arrange
        mockPrisma.sesionMesa.findUnique.mockRejectedValue(new Error('db caída'))

        // Act
        const resultado = webhook('APROBADO')

        // Assert
        await expect(resultado).resolves.toBeUndefined()
        expect(mockGateway.emitSesionCobrada).not.toHaveBeenCalled()
        expect(String(errorSpy.mock.calls[0][0])).toContain('mensaje="db caída"')
      })

      it('el emit va después de la transacción, no adentro', async () => {
        // Arrange
        mockPrisma.sesionMesa.findUnique.mockResolvedValue({ mesa: { id: 'mesa-1', numero: '5' } })
        let dentroDeLaTx = false
        mockPrisma.$transaction.mockImplementation(async (fn: any) => {
          dentroDeLaTx = true
          try {
            return await fn(tx)
          } finally {
            dentroDeLaTx = false
          }
        })
        let emitidoDentro: boolean | undefined
        mockGateway.emitSesionCobrada.mockImplementationOnce(() => {
          emitidoDentro = dentroDeLaTx
        })

        // Act
        await webhook('APROBADO')

        // Assert
        expect(emitidoDentro).toBe(false)
      })
    })

    it('pago no encontrado → no escribe, no emite, no consulta a MP y deja un warning (la notificación se ignora sin error)', async () => {
      // Arrange
      mockPrisma.pago.findUnique.mockResolvedValue(null)

      // Act
      const resultado = await webhook('APROBADO')

      // Assert
      expect(resultado).toBeUndefined()
      expect(mockMpOAuth.getAccessTokenDecrypted).not.toHaveBeenCalled()
      expect(mockMpProvider.processWebhook).not.toHaveBeenCalled()
      expect(mockPrisma.$transaction).not.toHaveBeenCalled()
      expect(mockGateway.emitSesionCobrada).not.toHaveBeenCalled()
      expect(warnSpy).toHaveBeenCalledTimes(1)
      expect(String(warnSpy.mock.calls[0][0])).toContain('pago pago-1 no encontrado, ignorando notificación')
    })

    describe('la caja del pago (#358)', () => {
      const orden = (fn: jest.Mock, vez = 0) => fn.mock.invocationCallOrder[vez]
      const updates = () => tx.pago.update.mock.calls.map(([arg]) => arg)
      const cubreElTotal = () => {
        mockDivision.calcularTotalSesion.mockResolvedValue(1000)
        tx.pago.findMany.mockResolvedValue([{ monto: 1000 }])
        mockPrisma.sesionMesa.findUnique.mockResolvedValue({ mesa: { id: 'mesa-1', numero: '5' } })
      }

      it('al aprobar, lee la caja con el tx (del restaurante de la URL) antes de escribir y la guarda en el mismo update, sin marca', async () => {
        pagoEnBase('pendiente')
        cubreElTotal()

        await webhook('APROBADO')

        expect(tx.turnoCaja.findFirst).toHaveBeenCalledWith({
          where: { cerradoEn: null, turno: { restauranteId: 'rest-1', cerradoEn: null } },
          orderBy: [{ caja: { createdAt: 'asc' } }, { caja: { id: 'asc' } }],
          select: { id: true },
        })
        expect(orden(tx.pago.findUnique)).toBeLessThan(orden(tx.turnoCaja.findFirst))
        expect(orden(tx.turnoCaja.findFirst)).toBeLessThan(orden(tx.pago.update))
        expect(updates()).toEqual([
          {
            where: { id: PAGO_ID },
            data: { estado: ESTADO_PAGO_APROBADO, referenciaExterna: 'mo-123', fechaCobro: expect.any(Date), turnoCajaId: 'apertura-1' },
          },
        ])
        expect(mockGateway.emitSesionCobrada).toHaveBeenCalled()
      })

      it('sin turno abierto: lo aprueba igual (la plata entró), sin caja y marcado "aprobado-sin-turno", en el mismo update', async () => {
        pagoEnBase('pendiente')
        cubreElTotal()
        tx.turnoCaja.findFirst.mockResolvedValue(null)

        await webhook('APROBADO')

        expect(updates()).toEqual([
          {
            where: { id: PAGO_ID },
            data: {
              estado: ESTADO_PAGO_APROBADO,
              referenciaExterna: 'mo-123',
              fechaCobro: expect.any(Date),
              turnoCajaId: null,
              requiereRevision: true,
              motivoRevision: MOTIVO_REVISION_APROBADO_SIN_TURNO,
            },
          },
        ])
        // La mesa se cobra igual: cubre el total.
        expect(tx.sesionMesa.updateMany).toHaveBeenCalled()
        expect(mockGateway.emitSesionCobrada).toHaveBeenCalled()
        expect(warnSpy.mock.calls.map(([m]) => String(m)).some((m) => m.includes('MP aprobado sin turno abierto'))).toBe(true)
      })

      it('sin turno y con la sesión ya cerrada: queda el primer motivo ("sin turno"); la segunda marca no lo pisa', async () => {
        pagoEnBase('pendiente')
        tx.turnoCaja.findFirst.mockResolvedValue(null)
        tx.sesionMesa.findUnique.mockResolvedValue({ estado: 'cerrada' })

        await webhook('APROBADO')

        expect(updates()).toEqual([
          {
            where: { id: PAGO_ID },
            data: expect.objectContaining({ turnoCajaId: null, requiereRevision: true, motivoRevision: MOTIVO_REVISION_APROBADO_SIN_TURNO }),
          },
          { where: { id: PAGO_ID }, data: { requiereRevision: true } },
        ])
      })

      it('sesión de 1000 y pago MP por 1200: aprobado, marcado "aprobado-de-mas", sesión cerrada', async () => {
        pagoEnBase('pendiente')
        mockDivision.calcularTotalSesion.mockResolvedValue(1000)
        tx.pago.findMany.mockResolvedValue([{ monto: 1200 }])

        await webhook('APROBADO')

        expect(updates()).toEqual([
          { where: { id: PAGO_ID }, data: expect.objectContaining({ estado: ESTADO_PAGO_APROBADO, turnoCajaId: 'apertura-1' }) },
          { where: { id: PAGO_ID }, data: { requiereRevision: true, motivoRevision: MOTIVO_REVISION_APROBADO_DE_MAS } },
        ])
        expect(tx.sesionMesa.updateMany).toHaveBeenCalled()
        expect(mockGateway.emitSesionCobrada).toHaveBeenCalled()
        expect(warnSpy.mock.calls.map(([m]) => String(m)).some((m) => m.includes('por más que el total'))).toBe(true)
      })

      it('sin turno abierto y pagado de más: "aprobado-de-mas" reemplaza a "aprobado-sin-turno", sin caja y con la sesión cerrada', async () => {
        pagoEnBase('pendiente')
        mockDivision.calcularTotalSesion.mockResolvedValue(1000)
        tx.pago.findMany.mockResolvedValue([{ monto: 1200 }])
        tx.turnoCaja.findFirst.mockResolvedValue(null)

        await webhook('APROBADO')

        expect(updates()).toEqual([
          { where: { id: PAGO_ID }, data: expect.objectContaining({ turnoCajaId: null, motivoRevision: MOTIVO_REVISION_APROBADO_SIN_TURNO }) },
          { where: { id: PAGO_ID }, data: { requiereRevision: true, motivoRevision: MOTIVO_REVISION_APROBADO_DE_MAS } },
        ])
        expect(tx.sesionMesa.updateMany).toHaveBeenCalled()
      })

      it('pagado de más con una marca anterior (otra notificación): no pisa el motivo', async () => {
        pagoEnBase('rechazado', 'mercadopago', 'rechazado', { requiereRevision: true })
        mockDivision.calcularTotalSesion.mockResolvedValue(1000)
        tx.pago.findMany.mockResolvedValue([{ monto: 1200 }])

        await webhook('APROBADO')

        expect(updates()[1]).toEqual({ where: { id: PAGO_ID }, data: { requiereRevision: true } })
      })

      it('con turno y con la sesión ya cerrada: queda en la caja y marcado "sesión cerrada"', async () => {
        pagoEnBase('pendiente')
        tx.sesionMesa.findUnique.mockResolvedValue({ estado: 'cerrada' })

        await webhook('APROBADO')

        expect(updates()).toEqual([
          { where: { id: PAGO_ID }, data: expect.objectContaining({ estado: ESTADO_PAGO_APROBADO, turnoCajaId: 'apertura-1' }) },
          { where: { id: PAGO_ID }, data: { requiereRevision: true, motivoRevision: MOTIVO_REVISION_APROBADO_SOBRE_SESION_CERRADA } },
        ])
        expect(updates()[0].data).not.toHaveProperty('requiereRevision')
      })

      it('sin turno y con una marca anterior: no pisa el motivo', async () => {
        pagoEnBase('rechazado', 'mercadopago', 'rechazado', { requiereRevision: true })
        cubreElTotal()
        tx.turnoCaja.findFirst.mockResolvedValue(null)

        await webhook('APROBADO')

        expect(updates()[0].data).toEqual(expect.objectContaining({ turnoCajaId: null, requiereRevision: true }))
        expect(updates()[0].data).not.toHaveProperty('motivoRevision')
      })

      it('aprobado sobre un pago cancelado: no lee la caja ni la guarda (la plata hay que devolverla)', async () => {
        pagoEnBase('pendiente', 'mercadopago', 'cancelado')
        tx.sesionMesa.findUnique.mockResolvedValue({ estado: 'cerrada' })

        await webhook('APROBADO')

        expect(tx.turnoCaja.findFirst).not.toHaveBeenCalled()
        expect(updates()).toEqual([
          {
            where: { id: PAGO_ID },
            data: { requiereRevision: true, motivoRevision: MOTIVO_REVISION_APROBADO_SOBRE_CANCELADO, referenciaExterna: 'mo-123' },
          },
        ])
      })

      it.each(['PENDIENTE', 'RECHAZADO'])('un %s no lee la caja ni la guarda', async (status) => {
        pagoEnBase('pendiente', 'mercadopago', 'pendiente', { referenciaExterna: 'otra' })

        await webhook(status)

        expect(tx.turnoCaja.findFirst).not.toHaveBeenCalled()
        expect(updates()).toHaveLength(1)
        expect(updates()[0].data).not.toHaveProperty('turnoCajaId')
        expect(updates()[0].data).not.toHaveProperty('requiereRevision')
      })

      it('el reintento por P2034 arranca la marca de cero: si el primer intento marcó y chocó, el segundo marca otra vez', async () => {
        pagoEnBase('pendiente')
        cubreElTotal()
        tx.turnoCaja.findFirst.mockResolvedValue(null)
        const p2034 = new Prisma.PrismaClientKnownRequestError('conflicto', { code: 'P2034', clientVersion: 'test' })
        // El primer intento corre entero y choca al commitear; el segundo, el reintento, commitea.
        mockPrisma.$transaction
          .mockImplementationOnce(async (fn: any) => {
            await fn(tx)
            throw p2034
          })
          .mockImplementationOnce((fn: any) => fn(tx))

        await webhook('APROBADO')

        const aprobaciones = updates().filter((u) => u.data.estado === ESTADO_PAGO_APROBADO)
        expect(aprobaciones).toHaveLength(2)
        expect(aprobaciones[1].data).toEqual(
          expect.objectContaining({ turnoCajaId: null, requiereRevision: true, motivoRevision: MOTIVO_REVISION_APROBADO_SIN_TURNO }),
        )
      })
    })
  })
})
