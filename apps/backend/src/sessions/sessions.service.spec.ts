import { randomInt } from 'crypto'
import { Test } from '@nestjs/testing'
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  NotFoundException,
} from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { Prisma } from '@prisma/client'
import { MENSAJE_ELEGIR_CAJA, MENSAJE_OPERACION_SIMULTANEA, MENSAJE_SIN_TURNO } from '../caja/conflictos'
import { MENSAJE_CAJA_NO_ABIERTA } from '../caja/movimientos.service'
import { LIMITE_CODIGO_SESION, SessionsService } from './sessions.service'
import { PrismaService } from '../prisma/prisma.service'
import { MenyuGateway } from '../gateway/menyu.gateway'
import { DivisionService } from '../comensales/division.service'
import { AccesoService } from '../auth/supabase/acceso.service'
import { CuentaDeClienteService } from '../auth/supabase/cuenta-de-cliente.service'
import { accesoDeTest, CUENTAS, MOZOS, MUNDO } from '../test/acceso-de-test'
import {
  ESTADO_PAGO_APROBADO,
  ESTADO_PAGO_PENDIENTE,
  ESTADO_PAGO_CANCELADO,
} from '../common/estado-pago.constant'

jest.mock('crypto', () => ({
  ...jest.requireActual('crypto'),
  // Espía sobre el randomInt real: los tests pueden fijar el valor con mockReturnValueOnce.
  randomInt: jest.fn(jest.requireActual('crypto').randomInt),
}))

const mockPrisma = {
  sesionMesa: {
    findFirst:  jest.fn(),
    findUnique: jest.fn(),
    create:     jest.fn(),
    update:     jest.fn(),
  },
  sesionMesaCliente: {
    findUnique: jest.fn(),
    count:      jest.fn(),
    create:     jest.fn(),
  },
  mesa: {
    findFirst:  jest.fn(),
    findUnique: jest.fn(),
    update:     jest.fn(),
  },
  pedidoItem: {
    findMany: jest.fn(),
  },
  mozo: {
    findUnique: jest.fn(),
  },
  cliente: {
    create: jest.fn(),
  },
  $transaction: jest.fn(),
}

const mockJwt = {
  verify: jest.fn(),
  sign: jest.fn(),
}

const mockGateway = {
  emitSesionCerrada: jest.fn(),
  emitSesionCobrada: jest.fn(),
  emitSesionAbierta: jest.fn(),
}

const mockDivision = {
  calcularTotalSesion: jest.fn(),
}

// La cuenta de cliente de Supabase (Fase 4b): cómo resuelve el `Cliente` se prueba en cuenta-de-cliente.service.spec.
const mockCuentas = {
  clienteDe: jest.fn(),
}

/** Un token con el encabezado de uno de Supabase (ES256). La firma no importa: la verifica CuentaDeClienteService. */
const TOKEN_DE_SUPABASE = [
  Buffer.from(JSON.stringify({ alg: 'ES256', kid: 'clave-del-proyecto', typ: 'JWT' })).toString('base64url'),
  Buffer.from(JSON.stringify({ sub: '6f1c2a40-2222-4a1b-9c3d-000000000001' })).toString('base64url'),
  'firma',
].join('.')

// Mock del cliente `tx` que recibe el callback de runSerializableTransaction.
// Cada test de registrarCobro fija explícitamente qué devuelve cada llamada.
function createTxMock() {
  return {
    pago: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      updateMany: jest.fn(),
      update: jest.fn(),
      create: jest.fn(),
    },
    sesionMesa: { findUnique: jest.fn(), updateMany: jest.fn() },
    mesa: { update: jest.fn() },
    turnoCaja: { findMany: jest.fn() },
  }
}

// La única caja abierta del turno abierto (#358), como la lee cajaDelCobro.
const UNA_CAJA_ABIERTA = { id: 'apertura-1', cajaId: 'caja-1' }

// El restaurante y su marca vienen activos: la baja de uno de los dos se prueba aparte, en "restaurante dado de baja".
const MESA_ABIERTA = {
  id: 'mesa-1',
  restauranteId: 'rest-1',
  restaurante: { modoSesion: 'abierto', activo: true, marca: { activo: true } },
}

const MESA_SEGURA = { ...MESA_ABIERTA, restaurante: { ...MESA_ABIERTA.restaurante, modoSesion: 'seguro' } }

const SESION_ACTIVA = {
  id: 'sesion-1',
  mesaId: 'mesa-1',
  codigoSesion: '042',
  estado: 'activa',
}

const INVITADO = { id: 'guest-1', nombre: 'Invitado' }

describe('SessionsService', () => {
  let service: SessionsService

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        SessionsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: JwtService,   useValue: mockJwt     },
        { provide: MenyuGateway, useValue: mockGateway },
        { provide: DivisionService, useValue: mockDivision },
        { provide: AccesoService, useValue: accesoDeTest() },
        { provide: CuentaDeClienteService, useValue: mockCuentas },
      ],
    }).compile()

    service = module.get(SessionsService)
    jest.clearAllMocks()
    mockJwt.sign.mockReturnValue('mock.session.jwt')
    mockPrisma.cliente.create.mockResolvedValue(INVITADO)
  })

  // ── generateCodigoSesion ──────────────────────────────────────────────

  describe('generateCodigoSesion', () => {
    it('genera un string de exactamente 3 caracteres', () => {
      for (let i = 0; i < 200; i++) {
        expect((service as any).generateCodigoSesion()).toHaveLength(3)
      }
    })

    it('el valor está entre "001" y "999" — nunca "000"', () => {
      for (let i = 0; i < 500; i++) {
        const codigo = (service as any).generateCodigoSesion()
        const num = parseInt(codigo, 10)
        expect(num).toBeGreaterThanOrEqual(1)
        expect(num).toBeLessThanOrEqual(999)
      }
    })

    it('tiene padding con ceros — "001" no "1"', () => {
      // randomInt(1, 1000) = 1 → padStart(3, '0') = '001'
      ;(randomInt as unknown as jest.Mock).mockReturnValueOnce(1)
      expect((service as any).generateCodigoSesion()).toBe('001')
    })

    it('sale de crypto.randomInt(1, 1000) y no de Math.random', () => {
      // Arrange
      const mathRandom = jest.spyOn(Math, 'random')
      ;(randomInt as unknown as jest.Mock).mockClear()

      // Act
      ;(service as any).generateCodigoSesion()

      // Assert: el extremo superior es exclusivo, así que 1000 deja 999 como máximo
      expect(randomInt).toHaveBeenCalledWith(1, 1000)
      expect(mathRandom).not.toHaveBeenCalled()
      mathRandom.mockRestore()
    })

    it('el extremo superior del rango da "999"', () => {
      ;(randomInt as unknown as jest.Mock).mockReturnValueOnce(999)
      expect((service as any).generateCodigoSesion()).toBe('999')
    })
  })

  // ── resolveClienteId ─────────────────────────────────────────────────

  describe('resolveClienteId', () => {
    const INVITADO_NUEVO = { data: { nombre: 'Invitado' } }

    it('token de la cuenta de Supabase → el Cliente de esa cuenta, sin crear un invitado', async () => {
      mockCuentas.clienteDe.mockResolvedValue('cli-supabase')

      const id = await (service as any).resolveClienteId(`Bearer ${TOKEN_DE_SUPABASE}`)

      expect(id).toBe('cli-supabase')
      expect(mockCuentas.clienteDe).toHaveBeenCalledWith(TOKEN_DE_SUPABASE)
      expect(mockPrisma.cliente.create).not.toHaveBeenCalled()
    })

    it('token de Supabase que no sirve (vencido, de otro proyecto) → invitado', async () => {
      mockCuentas.clienteDe.mockResolvedValue(null)

      const id = await (service as any).resolveClienteId(`Bearer ${TOKEN_DE_SUPABASE}`)

      expect(id).toBe('guest-1')
      expect(mockPrisma.cliente.create).toHaveBeenCalledWith(INVITADO_NUEVO)
    })

    // El login de `/auth` de web-cliente se retiró en la Fase 5: su token (HS256, firmado con JWT_SECRET) ya no
    // identifica a nadie. CuentaDeClienteService lo rechaza porque solo acepta ES256 y RS256.
    it('un token del login anterior (HS256) entra como invitado', async () => {
      const tokenHs256 = [
        Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
        Buffer.from(JSON.stringify({ sub: 'cli-1', tipo: 'cliente' })).toString('base64url'),
        'firma',
      ].join('.')
      mockCuentas.clienteDe.mockResolvedValue(null)

      const id = await (service as any).resolveClienteId(`Bearer ${tokenHs256}`)

      expect(id).toBe('guest-1')
      expect(mockJwt.verify).not.toHaveBeenCalled()
      expect(mockPrisma.cliente.create).toHaveBeenCalledWith(INVITADO_NUEVO)
    })

    it('token malformado → invitado', async () => {
      mockCuentas.clienteDe.mockResolvedValue(null)

      const id = await (service as any).resolveClienteId('Bearer not-a-jwt')

      expect(id).toBe('guest-1')
      expect(mockPrisma.cliente.create).toHaveBeenCalledWith(INVITADO_NUEVO)
    })

    it('sin header → invitado, sin preguntarle a Supabase', async () => {
      const id = await (service as any).resolveClienteId(undefined)

      expect(id).toBe('guest-1')
      expect(mockCuentas.clienteDe).not.toHaveBeenCalled()
      expect(mockPrisma.cliente.create).toHaveBeenCalledWith(INVITADO_NUEVO)
    })
  })

  // ── open ──────────────────────────────────────────────────────────────

  describe('open', () => {
    it('sin tableCode ni pin+restaurantId → lanza BadRequestException', async () => {
      await expect(service.open({})).rejects.toThrow(BadRequestException)
    })

    it('tableCode inexistente → lanza NotFoundException', async () => {
      mockPrisma.mesa.findFirst.mockResolvedValue(null)

      await expect(service.open({ tableCode: 'qr-no-existe' }))
        .rejects.toThrow(NotFoundException)
    })

    it('pin inexistente para ese restaurante → lanza NotFoundException', async () => {
      mockPrisma.mesa.findFirst.mockResolvedValue(null)

      await expect(service.open({ restauranteId: 'rest-1', pin: '9999' }))
        .rejects.toThrow(NotFoundException)
    })

    describe('la mesa se resuelve antes de crear al cliente invitado', () => {
      it('tableCode inexistente → no se crea ningún cliente invitado', async () => {
        mockPrisma.mesa.findFirst.mockResolvedValue(null)

        await expect(service.open({ tableCode: 'qr-no-existe' })).rejects.toThrow(NotFoundException)

        expect(mockPrisma.cliente.create).not.toHaveBeenCalled()
      })

      it('pin inexistente → no se crea ningún cliente invitado', async () => {
        mockPrisma.mesa.findFirst.mockResolvedValue(null)

        await expect(service.open({ restauranteId: 'rest-1', pin: '9999' })).rejects.toThrow(NotFoundException)

        expect(mockPrisma.cliente.create).not.toHaveBeenCalled()
      })

      it('con un JWT, una mesa inexistente tampoco consulta al cliente', async () => {
        mockPrisma.mesa.findFirst.mockResolvedValue(null)

        await expect(service.open({ tableCode: 'qr-no-existe' }, `Bearer ${TOKEN_DE_SUPABASE}`)).rejects.toThrow(NotFoundException)

        expect(mockCuentas.clienteDe).not.toHaveBeenCalled()
      })

      it('QR de otro restaurante → no se crea ningún cliente invitado ni se mira la sesión', async () => {
        mockPrisma.mesa.findFirst.mockResolvedValue(MESA_ABIERTA)

        await expect(service.open({ tableCode: 'qr-abc', restauranteId: 'otro-rest' })).rejects.toThrow(ConflictException)

        expect(mockPrisma.cliente.create).not.toHaveBeenCalled()
        expect(mockPrisma.sesionMesa.findFirst).not.toHaveBeenCalled()
        expect(mockPrisma.sesionMesa.create).not.toHaveBeenCalled()
      })
    })

    describe('un rechazo al unirse a una sesión no deja un cliente invitado', () => {
      const unirseConCodigo = (codigoSesion?: string): Promise<unknown> => service.open({ tableCode: 'qr-abc', codigoSesion })

      it.each<[string, number, string | undefined, () => Promise<void>]>([
        ['sin código', 403, undefined, async () => undefined],
        ['con código incorrecto', 403, '999', async () => undefined],
        [
          'con la mesa bloqueada por códigos incorrectos',
          429,
          '042',
          async () => {
            for (let i = 0; i < LIMITE_CODIGO_SESION.maxFallos; i++) {
              await unirseConCodigo('999').catch(() => undefined)
            }
            mockPrisma.cliente.create.mockClear()
          },
        ],
      ])('modo seguro %s → %i y no crea al cliente invitado', async (_caso, estado, codigoSesion, preparar) => {
        // Arrange
        mockPrisma.mesa.findFirst.mockResolvedValue(MESA_SEGURA)
        mockPrisma.sesionMesa.findFirst.mockResolvedValue(SESION_ACTIVA)
        await preparar()

        // Act
        const error = await unirseConCodigo(codigoSesion).catch((e: unknown) => e)

        // Assert
        expect(error).toBeInstanceOf(HttpException)
        expect((error as HttpException).getStatus()).toBe(estado)
        expect(mockPrisma.cliente.create).not.toHaveBeenCalled()
        expect(mockPrisma.sesionMesaCliente.create).not.toHaveBeenCalled()
      })
    })

    // B-46: sin tope de personas por mesa: con uno, cualquiera con el QR la llenaba y dejaba afuera a los que están sentados
    it('una mesa con mucha gente conectada igual deja entrar a quien escanea', async () => {
      mockPrisma.mesa.findFirst.mockResolvedValue(MESA_ABIERTA)
      mockPrisma.sesionMesa.findFirst.mockResolvedValue(SESION_ACTIVA)
      mockPrisma.sesionMesaCliente.count.mockResolvedValue(150)
      mockPrisma.sesionMesaCliente.findUnique.mockResolvedValue(null)
      mockPrisma.sesionMesaCliente.create.mockResolvedValue({})

      await expect(service.open({ tableCode: 'qr-abc' })).resolves.toMatchObject({ sesionId: SESION_ACTIVA.id })
    })

    // Caracterización: el primer cliente de una sesión que abrió el staff (clienteId null, sin participantes) entra
    // sin código y queda como anfitrión, aun en modo seguro. Lo deciden sesionActiva.clienteId y la cantidad de
    // participantes de la sesión, no el cliente que entra.
    describe('sesión abierta por el staff (modo seguro)', () => {
      const SESION_DEL_STAFF = { id: 'sesion-staff', mesaId: 'mesa-1', codigoSesion: '042', clienteId: null, estado: 'activa' }

      function sesionDelStaffCon(participantes: number) {
        mockPrisma.mesa.findFirst.mockResolvedValue(MESA_SEGURA)
        mockPrisma.sesionMesa.findFirst.mockResolvedValue(SESION_DEL_STAFF)
        mockPrisma.sesionMesaCliente.count.mockResolvedValue(participantes)
        mockPrisma.sesionMesaCliente.findUnique.mockResolvedValue(null)
        mockPrisma.sesionMesaCliente.create.mockResolvedValue({})
      }

      it('el primer cliente entra sin código, como anfitrión, y queda como participante 1', async () => {
        // Arrange
        sesionDelStaffCon(0)

        // Act
        const result = await service.open({ tableCode: 'qr-abc' })

        // Assert
        expect(result).toMatchObject({ sesionId: 'sesion-staff', esAnfitrion: true, clienteId: INVITADO.id, codigoSesion: '042' })
        expect(mockPrisma.sesionMesaCliente.create).toHaveBeenCalledWith({
          data: { sesionId: 'sesion-staff', clienteId: INVITADO.id, orden: 1 },
        })
        expect(mockPrisma.sesionMesa.create).not.toHaveBeenCalled()
      })

      it('con un participante ya adentro, el siguiente cliente sin código recibe 403', async () => {
        // Arrange
        sesionDelStaffCon(1)

        // Act
        const unirse = service.open({ tableCode: 'qr-abc' })

        // Assert
        await expect(unirse).rejects.toThrow(ForbiddenException)
        await expect(unirse).rejects.toThrow('Esta mesa requiere código de sesión para unirse')
        expect(mockPrisma.sesionMesaCliente.create).not.toHaveBeenCalled()
      })

      it('con un participante ya adentro, el siguiente cliente con el código correcto entra sin ser anfitrión', async () => {
        // Arrange
        sesionDelStaffCon(1)

        // Act
        const result = await service.open({ tableCode: 'qr-abc', codigoSesion: '042' })

        // Assert
        expect(result).toMatchObject({ sesionId: 'sesion-staff', esAnfitrion: false })
        expect(mockPrisma.sesionMesaCliente.create).toHaveBeenCalledWith({
          data: { sesionId: 'sesion-staff', clienteId: INVITADO.id, orden: 2 },
        })
      })
    })

    // B-07: dos escaneos de una mesa libre a la vez. Los dos ven "sin sesión activa" y tratan de crearla; el índice único
    // parcial deja pasar a uno, y el otro recibe el P2002 y tiene que entrar a la sesión que ganó, con las reglas de un segundo
    // cliente. Que el índice exista de verdad lo prueba sessions.e2e-spec.ts; acá, lo que hace el service con ese error.
    describe('la mesa la abrió otra persona un instante antes (B-07)', () => {
      const SESION_GANADORA = { id: 'sesion-ganadora', mesaId: 'mesa-1', codigoSesion: '777', clienteId: 'otro-cliente', estado: 'activa' }

      /** El P2002 del índice `sesion_mesa_mesa_id_activa_key`, con la forma que le da Prisma 6.19 con el adapter de pg. */
      function choqueDelIndice() {
        return new Prisma.PrismaClientKnownRequestError('Unique constraint failed on the fields: (`mesa_id`)', {
          code: 'P2002',
          clientVersion: 'test',
          meta: { modelName: 'SesionMesa', target: ['mesa_id'] },
        })
      }

      /** Primero la mesa está libre; cuando el que perdió vuelve a mirar, ya está la sesión del que ganó. */
      function laOtraPersonaGanoLaCarrera(mesa = MESA_ABIERTA) {
        mockPrisma.mesa.findFirst.mockResolvedValue(mesa)
        mockPrisma.sesionMesa.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(SESION_GANADORA)
        mockPrisma.$transaction.mockRejectedValueOnce(choqueDelIndice())
        mockPrisma.sesionMesaCliente.count.mockResolvedValue(1)
        mockPrisma.sesionMesaCliente.findUnique.mockResolvedValue(null)
        mockPrisma.sesionMesaCliente.create.mockResolvedValue({})
      }

      it('el que pierde entra a la sesión ganadora como segundo participante, sin ser anfitrión', async () => {
        // Arrange
        laOtraPersonaGanoLaCarrera()

        // Act
        const result = await service.open({ tableCode: 'qr-abc' })

        // Assert
        expect(result).toMatchObject({ sesionId: 'sesion-ganadora', codigoSesion: '777', esAnfitrion: false, clienteId: INVITADO.id })
        expect(mockPrisma.sesionMesaCliente.create).toHaveBeenCalledWith({
          data: { sesionId: 'sesion-ganadora', clienteId: INVITADO.id, orden: 2 },
        })
      })

      it('en modo seguro no entra sin el código: es un segundo cliente', async () => {
        // Arrange
        laOtraPersonaGanoLaCarrera(MESA_SEGURA)

        // Act
        const unirse = service.open({ tableCode: 'qr-abc' })

        // Assert
        await expect(unirse).rejects.toThrow('Esta mesa requiere código de sesión para unirse')
        expect(mockPrisma.sesionMesaCliente.create).not.toHaveBeenCalled()
      })

      it('en modo seguro entra con el código de la sesión ganadora', async () => {
        // Arrange
        laOtraPersonaGanoLaCarrera(MESA_SEGURA)

        // Act
        const result = await service.open({ tableCode: 'qr-abc', codigoSesion: '777' })

        // Assert
        expect(result).toMatchObject({ sesionId: 'sesion-ganadora', esAnfitrion: false })
      })

      it('si la ganadora ya se cerró cuando vuelve a mirar, responde 409 para reintentar y no crea otra', async () => {
        // Arrange
        mockPrisma.mesa.findFirst.mockResolvedValue(MESA_ABIERTA)
        mockPrisma.sesionMesa.findFirst.mockResolvedValue(null)
        mockPrisma.$transaction.mockRejectedValueOnce(choqueDelIndice())

        // Act
        const unirse = service.open({ tableCode: 'qr-abc' })

        // Assert
        await expect(unirse).rejects.toThrow(ConflictException)
        await expect(unirse).rejects.toThrow(MENSAJE_OPERACION_SIMULTANEA)
        expect(mockPrisma.sesionMesaCliente.create).not.toHaveBeenCalled()
      })

      it('un P2002 de otra cosa no se confunde con la carrera: se propaga', async () => {
        // Arrange
        mockPrisma.mesa.findFirst.mockResolvedValue(MESA_ABIERTA)
        mockPrisma.sesionMesa.findFirst.mockResolvedValue(null)
        const ajeno = new Prisma.PrismaClientKnownRequestError('otro único', {
          code: 'P2002',
          clientVersion: 'test',
          meta: { modelName: 'SesionMesaCliente', target: ['sesion_id', 'cliente_id'] },
        })
        mockPrisma.$transaction.mockRejectedValueOnce(ajeno)

        // Act / Assert
        await expect(service.open({ tableCode: 'qr-abc' })).rejects.toBe(ajeno)
      })
    })

    describe('openStaff: el comensal abrió la mesa un instante antes (B-07)', () => {
      const MESA_DEL_SALON = { id: 'mesa-1', numero: '1', restauranteId: MUNDO.REST_1, activo: true }
      const SESION_GANADORA = { id: 'sesion-ganadora', mesaId: 'mesa-1', codigoSesion: '777', clienteId: 'otro-cliente', estado: 'activa' }

      beforeEach(() => {
        mockPrisma.mesa.findUnique.mockResolvedValue(MESA_DEL_SALON)
      })

      it('devuelve la sesión del comensal, como una sesión que ya existía', async () => {
        // Arrange
        mockPrisma.sesionMesa.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(SESION_GANADORA)
        mockPrisma.$transaction.mockRejectedValueOnce(
          new Prisma.PrismaClientKnownRequestError('único', { code: 'P2002', clientVersion: 'test', meta: { modelName: 'SesionMesa', target: ['mesa_id'] } }),
        )

        // Act
        const result = await service.openStaff({ mesaId: 'mesa-1' }, CUENTAS.MOZO)

        // Assert
        expect(result).toEqual({
          sesionId: 'sesion-ganadora',
          mesaId: 'mesa-1',
          restauranteId: MUNDO.REST_1,
          codigoSesion: '777',
          numeroMesa: '1',
          esNueva: false,
        })
      })

      it('si la sesión ya se cerró cuando vuelve a mirar, responde 409', async () => {
        // Arrange
        mockPrisma.sesionMesa.findFirst.mockResolvedValue(null)
        mockPrisma.$transaction.mockRejectedValueOnce(
          new Prisma.PrismaClientKnownRequestError('único', { code: 'P2002', clientVersion: 'test', meta: { modelName: 'SesionMesa', target: ['mesa_id'] } }),
        )

        // Act / Assert
        await expect(service.openStaff({ mesaId: 'mesa-1' }, CUENTAS.MOZO)).rejects.toThrow(ConflictException)
      })
    })

    // B-27 de docs/calidad/revision-bugs: las pantallas de mesas del salón no se enteraban de que una mesa se abría.
    describe('avisa al salón que se abrió una mesa (B-27)', () => {
      beforeEach(() => {
        mockPrisma.mesa.findFirst.mockResolvedValue(MESA_ABIERTA)
        mockPrisma.sesionMesaCliente.count.mockResolvedValue(1)
        mockPrisma.sesionMesaCliente.findUnique.mockResolvedValue(null)
      })

      it('cuando se crea la sesión', async () => {
        mockPrisma.sesionMesa.findFirst.mockResolvedValue(null)
        mockPrisma.$transaction.mockResolvedValueOnce([{ id: 'sesion-nueva' }, {}])

        await service.open({ tableCode: 'qr-abc' })

        expect(mockGateway.emitSesionAbierta).toHaveBeenCalledWith('rest-1', { sesionId: 'sesion-nueva', mesaId: 'mesa-1' })
      })

      it('no cuando alguien se suma a una sesión que ya estaba abierta', async () => {
        mockPrisma.sesionMesa.findFirst.mockResolvedValue(SESION_ACTIVA)

        await service.open({ tableCode: 'qr-abc' })

        expect(mockGateway.emitSesionAbierta).not.toHaveBeenCalled()
      })

      it('no cuando otra persona la abrió un instante antes (ya avisó quien ganó)', async () => {
        mockPrisma.sesionMesa.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(SESION_ACTIVA)
        mockPrisma.$transaction.mockRejectedValueOnce(
          new Prisma.PrismaClientKnownRequestError('único', { code: 'P2002', clientVersion: 'test', meta: { modelName: 'SesionMesa', target: ['mesa_id'] } }),
        )

        await service.open({ tableCode: 'qr-abc' })

        expect(mockGateway.emitSesionAbierta).not.toHaveBeenCalled()
      })

      it('cuando la abre el personal (openStaff)', async () => {
        mockPrisma.mesa.findUnique.mockResolvedValue({ id: 'mesa-1', numero: '1', restauranteId: MUNDO.REST_1, activo: true })
        mockPrisma.sesionMesa.findFirst.mockResolvedValue(null)
        mockPrisma.$transaction.mockResolvedValueOnce([{ id: 'sesion-del-mozo' }, {}])

        await service.openStaff({ mesaId: 'mesa-1' }, CUENTAS.MOZO)

        expect(mockGateway.emitSesionAbierta).toHaveBeenCalledWith(MUNDO.REST_1, { sesionId: 'sesion-del-mozo', mesaId: 'mesa-1' })
      })
    })

    describe('restauranteId junto con tableCode (D11)', () => {
      it('QR de una mesa de otro restaurante → 409 con un mensaje claro', async () => {
        mockPrisma.mesa.findFirst.mockResolvedValue(MESA_ABIERTA)

        await expect(service.open({ tableCode: 'qr-abc', restauranteId: 'otro-rest' }))
          .rejects.toThrow('Ese QR no es de este restaurante')
      })

      it('QR de una mesa del mismo restaurante → abre la sesión', async () => {
        mockPrisma.mesa.findFirst.mockResolvedValue(MESA_ABIERTA)
        mockPrisma.sesionMesa.findFirst.mockResolvedValue(SESION_ACTIVA)
        mockPrisma.sesionMesaCliente.findUnique.mockResolvedValue(null)
        mockPrisma.sesionMesaCliente.count.mockResolvedValue(1)
        mockPrisma.sesionMesaCliente.create.mockResolvedValue({})

        const result = await service.open({ tableCode: 'qr-abc', restauranteId: 'rest-1' })

        expect(result.sesionId).toBe('sesion-1')
        expect(result.restauranteId).toBe('rest-1')
      })

      it('sin restauranteId el QR se resuelve igual que antes (cualquier restaurante)', async () => {
        mockPrisma.mesa.findFirst.mockResolvedValue({ ...MESA_ABIERTA, restauranteId: 'cualquiera' })
        mockPrisma.sesionMesa.findFirst.mockResolvedValue(SESION_ACTIVA)
        mockPrisma.sesionMesaCliente.findUnique.mockResolvedValue({ id: 'smc-1' })

        const result = await service.open({ tableCode: 'qr-abc' })

        expect(result.restauranteId).toBe('cualquiera')
      })

      it('el QR se busca solo por su código y que la mesa esté activa (la comparación con el restaurante es aparte)', async () => {
        mockPrisma.mesa.findFirst.mockResolvedValue(null)

        await expect(service.open({ tableCode: 'qr-abc', restauranteId: 'rest-1' })).rejects.toThrow(NotFoundException)

        expect(mockPrisma.mesa.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({ where: { qrToken: 'qr-abc', activo: true } }),
        )
      })

      it('el PIN se busca dentro del restaurante indicado', async () => {
        mockPrisma.mesa.findFirst.mockResolvedValue(null)

        await expect(service.open({ restauranteId: 'rest-1', pin: '1234' })).rejects.toThrow(NotFoundException)

        expect(mockPrisma.mesa.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({ where: { restauranteId: 'rest-1', pin: '1234', activo: true } }),
        )
      })

      it('un PIN de otro restaurante no encuentra la mesa (no se crea el invitado)', async () => {
        mockPrisma.mesa.findFirst.mockResolvedValue(null)

        await expect(service.open({ restauranteId: 'otro-rest', pin: '1234' })).rejects.toThrow('Mesa no encontrada')

        expect(mockPrisma.cliente.create).not.toHaveBeenCalled()
      })
    })

    describe('restaurante dado de baja (docs/plan-consola-root.md, sección 6)', () => {
      const conRestaurante = (cambios: { activo?: boolean; marcaActiva?: boolean }) => ({
        ...MESA_ABIERTA,
        restaurante: {
          ...MESA_ABIERTA.restaurante,
          activo: cambios.activo ?? true,
          marca: { activo: cambios.marcaActiva ?? true },
        },
      })

      it.each([
        ['el restaurante', { activo: false }],
        ['su marca', { marcaActiva: false }],
        ['los dos', { activo: false, marcaActiva: false }],
      ])('mesa libre y dado de baja %s → 403 "Este restaurante no está disponible", sin crear nada', async (_quien, cambios) => {
        mockPrisma.mesa.findFirst.mockResolvedValue(conRestaurante(cambios))
        mockPrisma.sesionMesa.findFirst.mockResolvedValue(null)

        await expect(service.open({ tableCode: 'qr-abc' })).rejects.toThrow(
          new ForbiddenException('Este restaurante no está disponible'),
        )

        expect(mockPrisma.cliente.create).not.toHaveBeenCalled()
        expect(mockPrisma.sesionMesa.create).not.toHaveBeenCalled()
        expect(mockPrisma.$transaction).not.toHaveBeenCalled()
        expect(mockPrisma.mesa.update).not.toHaveBeenCalled()
      })

      it('lo mismo por PIN, y no cuenta como un PIN equivocado (el PIN estaba bien)', async () => {
        mockPrisma.mesa.findFirst.mockResolvedValue(conRestaurante({ activo: false }))
        mockPrisma.sesionMesa.findFirst.mockResolvedValue(null)

        for (let i = 0; i < 20; i++) {
          await expect(service.open({ restauranteId: 'rest-1', pin: '1234' })).rejects.toThrow('Este restaurante no está disponible')
        }
      })

      it('con una sesión ya abierta se deja terminar: quien se suma o vuelve a escanear su QR entra igual', async () => {
        mockPrisma.mesa.findFirst.mockResolvedValue(conRestaurante({ marcaActiva: false }))
        mockPrisma.sesionMesa.findFirst.mockResolvedValue(SESION_ACTIVA)
        mockPrisma.sesionMesaCliente.findUnique.mockResolvedValue(null)
        mockPrisma.sesionMesaCliente.count.mockResolvedValue(1)
        mockPrisma.sesionMesaCliente.create.mockResolvedValue({})

        const result = await service.open({ tableCode: 'qr-abc' })

        expect(result.sesionId).toBe('sesion-1')
        expect(mockPrisma.sesionMesa.create).not.toHaveBeenCalled()
      })

      it('quien ya participaba de la sesión vuelve a entrar sin sumarse de nuevo', async () => {
        mockPrisma.mesa.findFirst.mockResolvedValue(conRestaurante({ activo: false }))
        mockPrisma.sesionMesa.findFirst.mockResolvedValue(SESION_ACTIVA)
        mockPrisma.sesionMesaCliente.findUnique.mockResolvedValue({ sesionId: 'sesion-1', clienteId: INVITADO.id })
        mockPrisma.sesionMesaCliente.count.mockResolvedValue(1)

        const result = await service.open({ tableCode: 'qr-abc' })

        expect(result.sesionId).toBe('sesion-1')
        expect(mockPrisma.sesionMesaCliente.create).not.toHaveBeenCalled()
      })

      it('reactivado (restaurante y marca activos) abre la mesa como siempre', async () => {
        mockPrisma.mesa.findFirst.mockResolvedValue(conRestaurante({}))
        mockPrisma.sesionMesa.findFirst.mockResolvedValue(null)
        mockPrisma.$transaction.mockResolvedValue([{ id: 'nueva-sesion', codigoSesion: '007' }, { id: 'mesa-1' }])

        const result = await service.open({ tableCode: 'qr-abc' })

        expect(result.sesionId).toBe('nueva-sesion')
      })

      it('la mesa se pide junto con la disponibilidad del restaurante y de su marca', async () => {
        mockPrisma.mesa.findFirst.mockResolvedValue(null)

        await expect(service.open({ tableCode: 'qr-abc' })).rejects.toThrow(NotFoundException)

        expect(mockPrisma.mesa.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({
            include: { restaurante: { select: { modoSesion: true, activo: true, marca: { select: { activo: true } } } } },
          }),
        )
      })
    })

    it('mesa sin sesión activa → crea SesionMesa con participante orden:1, devuelve esAnfitrion: true', async () => {
      mockPrisma.mesa.findFirst.mockResolvedValue(MESA_ABIERTA)
      mockPrisma.sesionMesa.findFirst.mockResolvedValue(null)
      mockPrisma.sesionMesa.create.mockResolvedValue({ id: 'nueva-sesion', codigoSesion: '007' })
      mockPrisma.$transaction.mockResolvedValue([
        { id: 'nueva-sesion', codigoSesion: '007' },
        { id: 'mesa-1', estado: 'ocupada' },
      ])

      const result = await service.open({ tableCode: 'qr-abc' })

      expect(mockPrisma.sesionMesa.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            participantes: { create: { clienteId: INVITADO.id, orden: 1 } },
          }),
        }),
      )
      expect(result.esAnfitrion).toBe(true)
      expect(result.sesionId).toBe('nueva-sesion')
    })

    it('sesión activa en modo "abierto" → devuelve mismo sesionId, esAnfitrion: false', async () => {
      mockPrisma.mesa.findFirst.mockResolvedValue(MESA_ABIERTA)
      mockPrisma.sesionMesa.findFirst.mockResolvedValue(SESION_ACTIVA)
      mockPrisma.sesionMesaCliente.findUnique.mockResolvedValue(null)
      mockPrisma.sesionMesaCliente.count.mockResolvedValue(1)
      mockPrisma.sesionMesaCliente.create.mockResolvedValue({})

      const result = await service.open({ tableCode: 'qr-abc' })

      expect(result.sesionId).toBe('sesion-1')
      expect(result.esAnfitrion).toBe(false)
      expect(mockPrisma.sesionMesa.create).not.toHaveBeenCalled()
    })

    it('modo "seguro" sin codigoSesion → ForbiddenException con mensaje correcto', async () => {
      mockPrisma.mesa.findFirst.mockResolvedValue(MESA_SEGURA)
      mockPrisma.sesionMesa.findFirst.mockResolvedValue(SESION_ACTIVA)

      await expect(service.open({ tableCode: 'qr-abc' }))
        .rejects.toThrow('Esta mesa requiere código de sesión para unirse')
    })

    it('modo "seguro" con código incorrecto → lanza ForbiddenException', async () => {
      mockPrisma.mesa.findFirst.mockResolvedValue(MESA_SEGURA)
      mockPrisma.sesionMesa.findFirst.mockResolvedValue(SESION_ACTIVA)

      await expect(service.open({ tableCode: 'qr-abc', codigoSesion: '999' }))
        .rejects.toThrow(ForbiddenException)
    })

    it('modo "seguro" con código correcto → devuelve mismo sesionId, esAnfitrion: false', async () => {
      mockPrisma.mesa.findFirst.mockResolvedValue(MESA_SEGURA)
      mockPrisma.sesionMesa.findFirst.mockResolvedValue(SESION_ACTIVA)
      mockPrisma.sesionMesaCliente.findUnique.mockResolvedValue(null)
      mockPrisma.sesionMesaCliente.count.mockResolvedValue(1)
      mockPrisma.sesionMesaCliente.create.mockResolvedValue({})

      const result = await service.open({ tableCode: 'qr-abc', codigoSesion: '042' })

      expect(result.sesionId).toBe('sesion-1')
      expect(result.esAnfitrion).toBe(false)
    })

    it('cliente que ya participa → no duplica SesionMesaCliente (idempotente)', async () => {
      mockPrisma.mesa.findFirst.mockResolvedValue(MESA_ABIERTA)
      mockPrisma.sesionMesa.findFirst.mockResolvedValue(SESION_ACTIVA)
      mockPrisma.sesionMesaCliente.findUnique.mockResolvedValue({ id: 'smc-1', clienteId: 'guest-1' })

      await service.open({ tableCode: 'qr-abc' })

      expect(mockPrisma.sesionMesaCliente.create).not.toHaveBeenCalled()
    })

    it('token de la cuenta en el header → reutiliza su clienteId, no crea invitado', async () => {
      mockCuentas.clienteDe.mockResolvedValue('cli-1')
      mockPrisma.mesa.findFirst.mockResolvedValue(MESA_ABIERTA)
      mockPrisma.sesionMesa.findFirst.mockResolvedValue(null)
      mockPrisma.sesionMesa.create.mockResolvedValue({ id: 'nueva-sesion', codigoSesion: '042' })
      mockPrisma.$transaction.mockResolvedValue([
        { id: 'nueva-sesion', codigoSesion: '042' },
        { id: 'mesa-1', estado: 'ocupada' },
      ])

      const result = await service.open({ tableCode: 'qr-abc' }, `Bearer ${TOKEN_DE_SUPABASE}`)

      expect(mockPrisma.cliente.create).not.toHaveBeenCalled()
      expect(result.clienteId).toBe('cli-1')
    })

    it('con la cuenta de Supabase la mesa queda a nombre de su Cliente: anfitrión, participante y token de la sesión', async () => {
      mockCuentas.clienteDe.mockResolvedValue('cli-supabase')
      mockPrisma.mesa.findFirst.mockResolvedValue(MESA_ABIERTA)
      mockPrisma.sesionMesa.findFirst.mockResolvedValue(null)
      mockPrisma.sesionMesa.create.mockResolvedValue({ id: 'nueva-sesion', codigoSesion: '042' })
      mockPrisma.$transaction.mockResolvedValue([
        { id: 'nueva-sesion', codigoSesion: '042' },
        { id: 'mesa-1', estado: 'ocupada' },
      ])

      const result = await service.open({ tableCode: 'qr-abc' }, `Bearer ${TOKEN_DE_SUPABASE}`)

      expect(result.clienteId).toBe('cli-supabase')
      expect(mockPrisma.sesionMesa.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          clienteId: 'cli-supabase',
          participantes: { create: { clienteId: 'cli-supabase', orden: 1 } },
        }),
      })
      expect(mockJwt.sign).toHaveBeenCalledWith(expect.objectContaining({ sub: 'cli-supabase', tipo: 'cliente' }))
      expect(mockPrisma.cliente.create).not.toHaveBeenCalled()
    })

    it('con la cuenta de Supabase, una mesa que no existe no llega a resolver la cuenta', async () => {
      mockPrisma.mesa.findFirst.mockResolvedValue(null)

      await expect(service.open({ tableCode: 'qr-no-existe' }, `Bearer ${TOKEN_DE_SUPABASE}`)).rejects.toThrow(NotFoundException)

      expect(mockCuentas.clienteDe).not.toHaveBeenCalled()
    })
  })

  // ── registrarCobro ───────────────────────────────────────────────────

  describe('registrarCobro', () => {
    const SESION_PARA_COBRO = {
      id: 'sesion-1',
      cerradaEn: null,
      mesaId: 'mesa-1',
      mesa: { id: 'mesa-1', numero: '5', restauranteId: MUNDO.REST_1 },
    }

    const USER_MOZO = CUENTAS.MOZO

    const DTO_BASE = { metodoPago: 'efectivo' as const }

    // Fecha fija: la ventana de 10 min de registrarCobro se evalúa contra new Date().
    const AHORA = new Date('2026-10-12T15:00:00.000Z')
    const hace = (min: number) => new Date(AHORA.getTime() - min * 60_000)
    const pagoMp = (id: string, monto: number, createdAt: Date) => ({
      id,
      monto,
      metodo: 'mercadopago',
      estado: ESTADO_PAGO_PENDIENTE,
      createdAt,
    })

    let tx: ReturnType<typeof createTxMock>

    // tx.pago.updateMany se usa dos veces: para cancelar los MP pendientes (por id, con su confirmación) y, al cerrar,
    // en cerrarSesionDeMesa para cancelar lo que quede pendiente de la sesión.
    const CANCELACION_AL_CERRAR = {
      where: { sesionId: 'sesion-1', estado: ESTADO_PAGO_PENDIENTE },
      data: { estado: ESTADO_PAGO_CANCELADO },
    }
    const cancelacionesDeMp = () =>
      tx.pago.updateMany.mock.calls.filter(([args]) => args.where.id !== undefined).map(([args]) => args.where.id.in)

    beforeEach(() => {
      // Solo Date es falso: el resto de los timers (y las promesas) siguen reales.
      jest.useFakeTimers({
        now: AHORA,
        doNotFake: [
          'nextTick', 'setImmediate', 'setTimeout', 'clearTimeout',
          'setInterval', 'clearInterval', 'queueMicrotask',
        ],
      })
      mockPrisma.sesionMesa.findUnique.mockResolvedValue(SESION_PARA_COBRO)
      tx = createTxMock()
      mockPrisma.$transaction.mockImplementation((fn: any) => fn(tx))
      // Por defecto la sesión sigue activa dentro de la tx y el cierre (cerrarSesionDeMesa) la encuentra activa.
      tx.sesionMesa.findUnique.mockResolvedValue({ estado: 'activa' })
      tx.sesionMesa.updateMany.mockResolvedValue({ count: 1 })
      // Por defecto no hay efectivo pendiente: se crea una fila nueva.
      tx.pago.findFirst.mockResolvedValue(null)
      // Por defecto hay un turno abierto con una sola caja (#358): el cobro va ahí.
      tx.turnoCaja.findMany.mockResolvedValue([UNA_CAJA_ABIERTA])
    })

    afterEach(() => {
      jest.useRealTimers()
    })

    it('MP pendiente reciente y no viene el flag → 409, ningún pago se modifica', async () => {
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
      tx.pago.findMany
        .mockResolvedValueOnce([]) // aprobados previos: saldoPendiente > 0, sigue el flujo
        .mockResolvedValueOnce([pagoMp('pago-mp1', 300, hace(3))]) // MP pendientes

      let error: unknown
      try {
        await service.registrarCobro('sesion-1', DTO_BASE, USER_MOZO)
      } catch (e) {
        error = e
      }
      expect(error).toBeInstanceOf(ConflictException)
      expect((error as Error).message).toBe(
        'Un comensal inició un pago por MercadoPago de $300.00 hace 3 minutos. Si cobrás la mesa, ese pago se cancela.',
      )

      expect(tx.pago.updateMany).not.toHaveBeenCalled()
      expect(tx.pago.update).not.toHaveBeenCalled()
      expect(tx.pago.create).not.toHaveBeenCalled()
      expect(tx.sesionMesa.updateMany).not.toHaveBeenCalled()
    })

    it('MP pendiente reciente y viene el flag → queda cancelado y el cobro se registra', async () => {
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
      tx.pago.findMany
        .mockResolvedValueOnce([]) // aprobados previos
        .mockResolvedValueOnce([pagoMp('pago-mp1', 300, hace(3))]) // MP pendientes
        .mockResolvedValueOnce([{ id: 'pago-nuevo', monto: 1000 }]) // aprobados post-insert
      tx.pago.updateMany.mockResolvedValue({ count: 1 })
      tx.pago.create.mockResolvedValue({ id: 'pago-nuevo' })

      const dto = { ...DTO_BASE, confirmarCancelacionPagosPendientes: true }
      const result = await service.registrarCobro('sesion-1', dto, USER_MOZO)

      expect(tx.pago.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['pago-mp1'] } },
        data: { estado: ESTADO_PAGO_CANCELADO },
      })
      expect(tx.pago.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ monto: 1000, estado: ESTADO_PAGO_APROBADO }),
        }),
      )
      expect(tx.sesionMesa.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'sesion-1', estado: 'activa' } }),
      )
      expect(mockGateway.emitSesionCobrada).toHaveBeenCalled()
      expect(result).toEqual({ ok: true })
    })

    it('sin MP pendientes → comportamiento igual que antes (sin cancelación)', async () => {
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
      tx.pago.findMany
        .mockResolvedValueOnce([]) // aprobados previos
        .mockResolvedValueOnce([]) // sin MP pendientes
        .mockResolvedValueOnce([{ id: 'pago-nuevo', monto: 1000 }]) // aprobados post-insert
      tx.pago.create.mockResolvedValue({ id: 'pago-nuevo' })

      const result = await service.registrarCobro('sesion-1', DTO_BASE, USER_MOZO)

      expect(tx.pago.updateMany).toHaveBeenCalledTimes(1) // solo la del cierre, ninguna de MP
      expect(tx.pago.updateMany).toHaveBeenCalledWith(CANCELACION_AL_CERRAR)
      expect(tx.sesionMesa.updateMany).toHaveBeenCalled()
      expect(result).toEqual({ ok: true })
    })

    it('la sesión se cierra solo cuando totalCubierto >= totalSesion', async () => {
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
      tx.pago.findMany
        .mockResolvedValueOnce([]) // aprobados previos
        .mockResolvedValueOnce([]) // sin MP pendientes
        .mockResolvedValueOnce([{ id: 'pago-nuevo', monto: 700 }]) // aprobados post-insert: no cubre el total
      tx.pago.create.mockResolvedValue({ id: 'pago-nuevo' })

      const result = await service.registrarCobro('sesion-1', DTO_BASE, USER_MOZO)

      expect(tx.sesionMesa.updateMany).not.toHaveBeenCalled()
      expect(tx.mesa.update).not.toHaveBeenCalled()
      expect(mockGateway.emitSesionCobrada).not.toHaveBeenCalled()
      expect(result).toEqual({ ok: true })
    })

    it('saldoPendiente <= 0 sin MP pendientes → BadRequestException', async () => {
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
      tx.pago.findMany.mockResolvedValueOnce([{ id: 'pago-viejo', monto: 1000 }]) // aprobados previos: ya cubre todo

      await expect(service.registrarCobro('sesion-1', DTO_BASE, USER_MOZO)).rejects.toThrow(
        'Esta sesión ya está completamente pagada',
      )
      expect(tx.pago.create).not.toHaveBeenCalled()
      expect(tx.pago.update).not.toHaveBeenCalled()
    })

    it('MP pendiente reciente Y la sesión ya está totalmente pagada, sin flag → el mozo ve "ya está pagada", no el 409 de confirmar cancelación', async () => {
      // El chequeo de saldo va antes que el de MP pendientes: ni siquiera se
      // llega a consultarlos en este escenario.
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
      tx.pago.findMany.mockResolvedValueOnce([{ id: 'pago-viejo', monto: 1000 }]) // aprobados previos: ya cubre todo

      let error: unknown
      try {
        await service.registrarCobro('sesion-1', DTO_BASE, USER_MOZO)
      } catch (e) {
        error = e
      }
      expect(error).toBeInstanceOf(BadRequestException)
      expect((error as Error).message).toBe('Esta sesión ya está completamente pagada')
      expect(tx.pago.findMany).toHaveBeenCalledTimes(1)
    })

    it('dos MP pendientes recientes sin flag → 409 con texto plural y total sumado', async () => {
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
      tx.pago.findMany
        .mockResolvedValueOnce([]) // aprobados previos
        .mockResolvedValueOnce([
          pagoMp('pago-mp1', 300, hace(7)),
          pagoMp('pago-mp2', 200, hace(3)),
        ])

      let error: unknown
      try {
        await service.registrarCobro('sesion-1', DTO_BASE, USER_MOZO)
      } catch (e) {
        error = e
      }
      expect(error).toBeInstanceOf(ConflictException)
      expect((error as Error).message).toBe(
        'Hay 2 pagos por MercadoPago sin terminar por un total de $500.00 (el más reciente hace 3 minutos). Si cobrás la mesa, se cancelan.',
      )
      expect(tx.pago.updateMany).not.toHaveBeenCalled()
    })

    it('varios MP pendientes recientes en cualquier orden → el 409 toma como "más reciente" al de menos minutos', async () => {
      // Arrange: el más reciente (1 min) viene primero en la lista y el más viejo (8 min) en el medio.
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
      tx.pago.findMany
        .mockResolvedValueOnce([]) // aprobados previos
        .mockResolvedValueOnce([
          pagoMp('pago-mp1', 100, hace(1)),
          pagoMp('pago-mp2', 150, hace(8)),
          pagoMp('pago-mp3', 250, hace(4)),
        ])

      // Act
      let error: unknown
      try {
        await service.registrarCobro('sesion-1', DTO_BASE, USER_MOZO)
      } catch (e) {
        error = e
      }

      // Assert
      expect(error).toBeInstanceOf(ConflictException)
      expect((error as Error).message).toBe(
        'Hay 3 pagos por MercadoPago sin terminar por un total de $500.00 (el más reciente hace 1 minuto). Si cobrás la mesa, se cancelan.',
      )
      expect(tx.pago.updateMany).not.toHaveBeenCalled()
    })

    // Ventana de VENTANA_MP_PENDIENTE_MS (10 min) con comparación estricta: ahora - createdAt < 10 min es reciente.
    // A los 10:00 exactos el pago ya es viejo: se cancela sin aviso y se cobra.
    it.each([
      ['9:59', 9 * 60 + 59, '409', []],
      ['10:00', 10 * 60, 'cobra', [['pago-mp1']]],
      ['10:01', 10 * 60 + 1, 'cobra', [['pago-mp1']]],
      ['11:00', 11 * 60, 'cobra', [['pago-mp1']]],
    ])('MP pendiente de hace %s (%i s) sin flag → %s', async (_antiguedad, segundos, esperado, cancelados) => {
      // Arrange
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
      tx.pago.findMany
        .mockResolvedValueOnce([]) // aprobados previos
        .mockResolvedValueOnce([pagoMp('pago-mp1', 300, new Date(AHORA.getTime() - segundos * 1000))])
        .mockResolvedValueOnce([{ id: 'pago-nuevo', monto: 1000 }]) // aprobados post-insert
      tx.pago.updateMany.mockResolvedValue({ count: 1 })
      tx.pago.create.mockResolvedValue({ id: 'pago-nuevo' })

      // Act
      const resultado = await service.registrarCobro('sesion-1', DTO_BASE, USER_MOZO).then(
        () => 'cobra',
        (e: unknown) => (e instanceof ConflictException ? '409' : e),
      )

      // Assert
      expect(resultado).toBe(esperado)
      expect(cancelacionesDeMp()).toEqual(cancelados)
      expect(tx.pago.create).toHaveBeenCalledTimes(esperado === 'cobra' ? 1 : 0)
    })

    it('MP pendiente reciente + MP pendiente viejo + flag → se cancelan ambos', async () => {
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
      tx.pago.findMany
        .mockResolvedValueOnce([]) // aprobados previos
        .mockResolvedValueOnce([
          pagoMp('pago-mp1', 300, hace(3)),
          pagoMp('pago-mp2', 200, hace(11)),
        ])
        .mockResolvedValueOnce([{ id: 'pago-nuevo', monto: 1000 }])
      tx.pago.updateMany.mockResolvedValue({ count: 2 })
      tx.pago.create.mockResolvedValue({ id: 'pago-nuevo' })

      const dto = { ...DTO_BASE, confirmarCancelacionPagosPendientes: true }
      await service.registrarCobro('sesion-1', dto, USER_MOZO)

      expect(tx.pago.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['pago-mp1', 'pago-mp2'] } },
        data: { estado: ESTADO_PAGO_CANCELADO },
      })
    })

    it('efectivo pendiente → sin 409, sin cancelaciones, se reutiliza esa fila', async () => {
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
      tx.pago.findMany
        .mockResolvedValueOnce([]) // aprobados previos
        .mockResolvedValueOnce([]) // sin MP pendientes
        .mockResolvedValueOnce([{ id: 'pago-ef', monto: 1000 }]) // aprobados post-update
      tx.pago.findFirst.mockResolvedValue({ id: 'pago-ef' })

      const result = await service.registrarCobro('sesion-1', DTO_BASE, USER_MOZO)

      expect(cancelacionesDeMp()).toEqual([])
      expect(tx.pago.create).not.toHaveBeenCalled()
      expect(tx.pago.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'pago-ef' },
          data: expect.objectContaining({
            estado: ESTADO_PAGO_APROBADO,
            monto: 1000,
            metodo: 'efectivo',
          }),
        }),
      )
      expect(result).toEqual({ ok: true })
    })

    it('con dos efectivos pendientes: reutiliza uno y el cierre cancela el otro, después de aprobar', async () => {
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
      tx.pago.findMany
        .mockResolvedValueOnce([]) // aprobados previos
        .mockResolvedValueOnce([]) // sin MP pendientes
        .mockResolvedValueOnce([{ id: 'pago-ef-1', monto: 1000 }]) // aprobados post-update
      tx.pago.findFirst.mockResolvedValue({ id: 'pago-ef-1' }) // el primero; pago-ef-2 sigue pendiente

      await service.registrarCobro('sesion-1', DTO_BASE, USER_MOZO)

      expect(tx.pago.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'pago-ef-1' } }))
      // El cierre cancela todo lo pendiente de la sesión, sin filtro de método ni de id: ahí entra pago-ef-2.
      expect(tx.pago.updateMany).toHaveBeenCalledTimes(1)
      expect(tx.pago.updateMany).toHaveBeenCalledWith(CANCELACION_AL_CERRAR)
      const orden = (fn: jest.Mock) => fn.mock.invocationCallOrder[0]
      expect(orden(tx.pago.update)).toBeLessThan(orden(tx.sesionMesa.updateMany))
      expect(orden(tx.sesionMesa.updateMany)).toBeLessThan(orden(tx.pago.updateMany))
    })

    it('camino feliz: cierra con el helper (sesión activa, libera la mesa) y emite sesionCobrada', async () => {
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
      tx.pago.findMany
        .mockResolvedValueOnce([]) // aprobados previos
        .mockResolvedValueOnce([]) // sin MP pendientes
        .mockResolvedValueOnce([{ id: 'pago-nuevo', monto: 1000 }]) // aprobados post-insert
      tx.pago.create.mockResolvedValue({ id: 'pago-nuevo' })

      await expect(service.registrarCobro('sesion-1', DTO_BASE, USER_MOZO)).resolves.toEqual({ ok: true })

      expect(tx.sesionMesa.findUnique).toHaveBeenCalledWith({ where: { id: 'sesion-1' }, select: { estado: true } })
      expect(tx.sesionMesa.updateMany).toHaveBeenCalledWith({
        where: { id: 'sesion-1', estado: 'activa' },
        data: { estado: 'cerrada', cerradaEn: AHORA },
      })
      expect(tx.mesa.update).toHaveBeenCalledWith({ where: { id: 'mesa-1' }, data: { estado: 'libre' } })
      expect(mockGateway.emitSesionCobrada).toHaveBeenCalledWith(MUNDO.REST_1, {
        sesionId: 'sesion-1',
        mesaId: 'mesa-1',
        mesaNumero: '5',
      })
    })

    it.each([
      ['cerrada', { estado: 'cerrada' }],
      ['inexistente', null],
    ])('sesión %s al releerla dentro de la tx → 400 antes de calcular, sin crear ni actualizar pagos', async (_caso, sesion) => {
      tx.sesionMesa.findUnique.mockResolvedValue(sesion) // afuera cerradaEn era null: la cerraron en el medio

      await expect(service.registrarCobro('sesion-1', DTO_BASE, USER_MOZO)).rejects.toThrow(
        new BadRequestException('La sesión ya fue cerrada'),
      )

      expect(mockDivision.calcularTotalSesion).not.toHaveBeenCalled()
      expect(tx.pago.create).not.toHaveBeenCalled()
      expect(tx.pago.update).not.toHaveBeenCalled()
      expect(tx.pago.updateMany).not.toHaveBeenCalled()
      expect(tx.sesionMesa.updateMany).not.toHaveBeenCalled()
      expect(tx.mesa.update).not.toHaveBeenCalled()
      expect(mockGateway.emitSesionCobrada).not.toHaveBeenCalled()
    })

    it('si otro la cierra después de la relectura (el helper da false) → 400, que revierte el cobro, y no emite', async () => {
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
      tx.pago.findMany
        .mockResolvedValueOnce([]) // aprobados previos
        .mockResolvedValueOnce([]) // sin MP pendientes
        .mockResolvedValueOnce([{ id: 'pago-nuevo', monto: 1000 }]) // aprobados post-insert
      tx.pago.create.mockResolvedValue({ id: 'pago-nuevo' })
      tx.sesionMesa.updateMany.mockResolvedValue({ count: 0 })

      await expect(service.registrarCobro('sesion-1', DTO_BASE, USER_MOZO)).rejects.toThrow(
        new BadRequestException('La sesión ya fue cerrada'),
      )

      expect(tx.pago.updateMany).not.toHaveBeenCalled()
      expect(tx.mesa.update).not.toHaveBeenCalled()
      expect(mockGateway.emitSesionCobrada).not.toHaveBeenCalled()
    })

    it('el paso 4 solo busca efectivo pendiente: no toma un MP ni la fila recién cancelada', async () => {
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
      tx.pago.findMany
        .mockResolvedValueOnce([]) // aprobados previos
        .mockResolvedValueOnce([pagoMp('pago-mp1', 300, hace(11))])
        .mockResolvedValueOnce([{ id: 'pago-nuevo', monto: 1000 }])
      tx.pago.updateMany.mockResolvedValue({ count: 1 })
      tx.pago.create.mockResolvedValue({ id: 'pago-nuevo' })

      await service.registrarCobro('sesion-1', DTO_BASE, USER_MOZO)

      expect(tx.pago.findMany).toHaveBeenNthCalledWith(2, {
        where: { sesionId: 'sesion-1', metodo: 'mercadopago', estado: ESTADO_PAGO_PENDIENTE },
      })
      expect(tx.pago.findFirst).toHaveBeenCalledWith({
        where: { sesionId: 'sesion-1', metodo: 'efectivo', estado: ESTADO_PAGO_PENDIENTE },
      })
      expect(tx.pago.update).not.toHaveBeenCalled() // el MP cancelado no se reutiliza
      expect(tx.pago.create).toHaveBeenCalled() // el cobro del mozo crea su propia fila
    })

    it('ninguna consulta de registrarCobro usa comensalId', async () => {
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
      tx.pago.findMany
        .mockResolvedValueOnce([]) // aprobados previos
        .mockResolvedValueOnce([pagoMp('pago-mp1', 300, hace(11))])
        .mockResolvedValueOnce([{ id: 'pago-nuevo', monto: 1000 }])
      tx.pago.updateMany.mockResolvedValue({ count: 1 })
      tx.pago.create.mockResolvedValue({ id: 'pago-nuevo' })

      await service.registrarCobro('sesion-1', DTO_BASE, USER_MOZO)

      const consultas = [
        ...tx.pago.findMany.mock.calls,
        ...tx.pago.findFirst.mock.calls,
        ...tx.pago.updateMany.mock.calls,
        ...tx.pago.create.mock.calls,
      ]
      expect(JSON.stringify(consultas)).not.toContain('comensalId')
    })

    describe('a nombre de quién queda el cobro (#356)', () => {
      const cobroQueCierra = () => {
        mockDivision.calcularTotalSesion.mockResolvedValue(1000)
        tx.pago.findMany
          .mockResolvedValueOnce([]) // aprobados previos
          .mockResolvedValueOnce([]) // sin MP pendientes
          .mockResolvedValueOnce([{ id: 'pago-nuevo', monto: 1000 }])
        tx.pago.create.mockResolvedValue({ id: 'pago-nuevo' })
      }

      it('un MOZO cobra con su propio Mozo aunque mande el de otro, y su cuenta queda en usuarioId', async () => {
        cobroQueCierra()

        await service.registrarCobro('sesion-1', { ...DTO_BASE, mozoId: 'mozo-ajeno' }, CUENTAS.MOZO)

        expect(tx.pago.create).toHaveBeenCalledWith({
          data: expect.objectContaining({ mozoId: MOZOS.DEL_MOZO.id, usuarioId: CUENTAS.MOZO.id }),
        })
        expect(mockPrisma.mozo.findUnique).not.toHaveBeenCalled()
      })

      it('un GERENTE cobra a su nombre y le atribuye el cobro a un mozo del restaurante', async () => {
        cobroQueCierra()
        mockPrisma.mozo.findUnique.mockResolvedValue({ restauranteId: MUNDO.REST_1, activo: true })

        await service.registrarCobro('sesion-1', { ...DTO_BASE, mozoId: 'mozo-7' }, CUENTAS.GERENTE)

        expect(tx.pago.create).toHaveBeenCalledWith({
          data: expect.objectContaining({ mozoId: 'mozo-7', usuarioId: CUENTAS.GERENTE.id }),
        })
      })

      it('el efectivo que pidió un comensal se reutiliza con la misma atribución', async () => {
        mockDivision.calcularTotalSesion.mockResolvedValue(1000)
        tx.pago.findMany
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([{ id: 'pago-ef', monto: 1000 }])
        tx.pago.findFirst.mockResolvedValue({ id: 'pago-ef', metodo: 'efectivo', estado: ESTADO_PAGO_PENDIENTE })

        await service.registrarCobro('sesion-1', DTO_BASE, CUENTAS.JEFE_SALON)

        expect(tx.pago.update).toHaveBeenCalledWith({
          where: { id: 'pago-ef' },
          data: expect.objectContaining({ mozoId: MOZOS.DEL_JEFE_SALON.id, usuarioId: CUENTAS.JEFE_SALON.id }),
        })
      })

      it.each([
        ['ROOT (no es un bypass)', CUENTAS.ROOT],
        ['la COCINA', CUENTAS.COCINA],
        ['el OWNER de otra marca', CUENTAS.OWNER_B],
      ])('%s no cobra (403) y no se abre la transacción', async (_caso, cuenta) => {
        await expect(service.registrarCobro('sesion-1', DTO_BASE, cuenta)).rejects.toThrow(ForbiddenException)

        expect(mockPrisma.$transaction).not.toHaveBeenCalled()
      })

      it('un mozo inválido indicado por el GERENTE falla antes de abrir la transacción', async () => {
        mockPrisma.mozo.findUnique.mockResolvedValue(null)

        await expect(service.registrarCobro('sesion-1', { ...DTO_BASE, mozoId: 'no-existe' }, CUENTAS.GERENTE)).rejects.toThrow(
          BadRequestException,
        )
        expect(mockPrisma.$transaction).not.toHaveBeenCalled()
      })

      it('una sesión ya cerrada: 400, y el permiso se pide antes', async () => {
        mockPrisma.sesionMesa.findUnique.mockResolvedValue({ ...SESION_PARA_COBRO, cerradaEn: new Date() })

        await expect(service.registrarCobro('sesion-1', DTO_BASE, CUENTAS.ROOT)).rejects.toThrow(ForbiddenException)
        await expect(service.registrarCobro('sesion-1', DTO_BASE, CUENTAS.MOZO)).rejects.toThrow(
          new BadRequestException('La sesión ya fue cerrada'),
        )
      })

      it('una sesión que no existe: 404', async () => {
        mockPrisma.sesionMesa.findUnique.mockResolvedValue(null)

        await expect(service.registrarCobro('no-existe', DTO_BASE, CUENTAS.MOZO)).rejects.toThrow(NotFoundException)
      })
    })

    describe('la caja del cobro (#358)', () => {
      const CAJA_2 = { id: 'apertura-2', cajaId: 'caja-2' }
      const orden = (fn: jest.Mock) => fn.mock.invocationCallOrder[0]
      const cobroQueCierra = () => {
        mockDivision.calcularTotalSesion.mockResolvedValue(1000)
        tx.pago.findMany
          .mockResolvedValueOnce([]) // aprobados previos
          .mockResolvedValueOnce([]) // sin MP pendientes
          .mockResolvedValueOnce([{ id: 'pago-nuevo', monto: 1000 }])
        tx.pago.create.mockResolvedValue({ id: 'pago-nuevo' })
      }
      const noEscribioNingunPago = () => {
        expect(tx.pago.create).not.toHaveBeenCalled()
        expect(tx.pago.update).not.toHaveBeenCalled()
        expect(tx.pago.updateMany).not.toHaveBeenCalled()
      }

      it('la caja se lee con el tx, del restaurante de la mesa, y queda en el pago con la propina', async () => {
        cobroQueCierra()

        await service.registrarCobro('sesion-1', { ...DTO_BASE, propina: 150.5 }, USER_MOZO)

        expect(tx.turnoCaja.findMany).toHaveBeenCalledWith({
          where: { cerradoEn: null, turno: { restauranteId: MUNDO.REST_1, cerradoEn: null } },
          select: { id: true, cajaId: true },
        })
        expect(tx.pago.create).toHaveBeenCalledWith({
          data: expect.objectContaining({ monto: 1000, turnoCajaId: 'apertura-1', propina: new Prisma.Decimal('150.5') }),
        })
      })

      it('sin turno abierto: 400, y no se escribe ningún pago (ni se cancelan los MP)', async () => {
        mockDivision.calcularTotalSesion.mockResolvedValue(1000)
        tx.pago.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([pagoMp('pago-mp1', 300, hace(30))])
        tx.turnoCaja.findMany.mockResolvedValue([])

        await expect(
          service.registrarCobro('sesion-1', { ...DTO_BASE, confirmarCancelacionPagosPendientes: true }, USER_MOZO),
        ).rejects.toThrow(new BadRequestException(MENSAJE_SIN_TURNO))

        noEscribioNingunPago()
        expect(mockGateway.emitSesionCobrada).not.toHaveBeenCalled()
      })

      it('sin turno y con un MP reciente sin flag: el 400 del turno va antes que el 409 de confirmar', async () => {
        mockDivision.calcularTotalSesion.mockResolvedValue(1000)
        tx.pago.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([pagoMp('pago-mp1', 300, hace(3))])
        tx.turnoCaja.findMany.mockResolvedValue([])

        await expect(service.registrarCobro('sesion-1', DTO_BASE, USER_MOZO)).rejects.toThrow(new BadRequestException(MENSAJE_SIN_TURNO))
      })

      it('la caja se lee después del saldo y antes de los MP pendientes y de cualquier escritura', async () => {
        mockDivision.calcularTotalSesion.mockResolvedValue(1000)
        tx.pago.findMany
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([pagoMp('pago-mp1', 300, hace(30))])
          .mockResolvedValueOnce([{ id: 'pago-nuevo', monto: 1000 }])
        tx.pago.create.mockResolvedValue({ id: 'pago-nuevo' })

        await service.registrarCobro('sesion-1', DTO_BASE, USER_MOZO)

        const lecturaDeLaCaja = orden(tx.turnoCaja.findMany)
        expect(tx.pago.findMany.mock.invocationCallOrder[0]).toBeLessThan(lecturaDeLaCaja) // los aprobados previos (saldo)
        expect(lecturaDeLaCaja).toBeLessThan(tx.pago.findMany.mock.invocationCallOrder[1]) // los MP pendientes
        expect(lecturaDeLaCaja).toBeLessThan(orden(tx.pago.updateMany))
        expect(lecturaDeLaCaja).toBeLessThan(orden(tx.pago.create))
      })

      it('"sesión cerrada" y "ya pagada" conservan su prioridad: no se lee la caja', async () => {
        tx.turnoCaja.findMany.mockResolvedValue([])
        tx.sesionMesa.findUnique.mockResolvedValueOnce({ estado: 'cerrada' })
        await expect(service.registrarCobro('sesion-1', DTO_BASE, USER_MOZO)).rejects.toThrow(
          new BadRequestException('La sesión ya fue cerrada'),
        )

        mockDivision.calcularTotalSesion.mockResolvedValue(1000)
        tx.pago.findMany.mockResolvedValueOnce([{ id: 'p', monto: 1000 }])
        await expect(service.registrarCobro('sesion-1', DTO_BASE, USER_MOZO)).rejects.toThrow(
          new BadRequestException('Esta sesión ya está completamente pagada'),
        )

        expect(tx.turnoCaja.findMany).not.toHaveBeenCalled()
      })

      it('dos cajas abiertas: sin cajaId 400 y no se escribe nada; con cajaId va a la indicada', async () => {
        tx.turnoCaja.findMany.mockResolvedValue([UNA_CAJA_ABIERTA, CAJA_2])
        mockDivision.calcularTotalSesion.mockResolvedValue(1000)
        tx.pago.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([])

        await expect(service.registrarCobro('sesion-1', DTO_BASE, USER_MOZO)).rejects.toThrow(new BadRequestException(MENSAJE_ELEGIR_CAJA))
        noEscribioNingunPago()

        cobroQueCierra()
        await service.registrarCobro('sesion-1', { ...DTO_BASE, cajaId: 'caja-2' }, USER_MOZO)
        expect(tx.pago.create).toHaveBeenCalledWith({ data: expect.objectContaining({ turnoCajaId: 'apertura-2' }) })
      })

      it('un cajaId que no está abierto en el turno: 400 y no se escribe nada', async () => {
        mockDivision.calcularTotalSesion.mockResolvedValue(1000)
        tx.pago.findMany.mockResolvedValueOnce([])

        await expect(service.registrarCobro('sesion-1', { ...DTO_BASE, cajaId: 'caja-ajena' }, USER_MOZO)).rejects.toThrow(
          new BadRequestException(MENSAJE_CAJA_NO_ABIERTA),
        )
        noEscribioNingunPago()
      })

      it('cajaId: null y propina: null cuentan como ausentes: la única caja y propina 0', async () => {
        cobroQueCierra()

        await service.registrarCobro('sesion-1', { ...DTO_BASE, cajaId: null, propina: null }, USER_MOZO)

        expect(tx.pago.create).toHaveBeenCalledWith({
          data: expect.objectContaining({ turnoCajaId: 'apertura-1', propina: new Prisma.Decimal(0) }),
        })
      })

      it('el efectivo pendiente reutilizado queda con la caja, la propina y el método del cobro', async () => {
        mockDivision.calcularTotalSesion.mockResolvedValue(1000)
        tx.pago.findMany
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([{ id: 'pago-ef', monto: 1000 }])
        tx.pago.findFirst.mockResolvedValue({ id: 'pago-ef' })

        await service.registrarCobro('sesion-1', { metodoPago: 'debito', propina: 80 }, USER_MOZO)

        expect(tx.pago.create).not.toHaveBeenCalled()
        expect(tx.pago.update).toHaveBeenCalledWith({
          where: { id: 'pago-ef' },
          data: expect.objectContaining({ metodo: 'debito', turnoCajaId: 'apertura-1', propina: new Prisma.Decimal(80) }),
        })
      })

      it('mercadopago registrado por el mozo también va a la caja', async () => {
        cobroQueCierra()

        await service.registrarCobro('sesion-1', { metodoPago: 'mercadopago' }, USER_MOZO)

        expect(tx.pago.create).toHaveBeenCalledWith({
          data: expect.objectContaining({ metodo: 'mercadopago', turnoCajaId: 'apertura-1' }),
        })
      })

      it('un P2034 que sobrevive al reintento: 409 genérico, y no emite', async () => {
        const p2034 = new Prisma.PrismaClientKnownRequestError('conflicto', { code: 'P2034', clientVersion: 'test' })
        mockPrisma.$transaction.mockRejectedValue(p2034)

        await expect(service.registrarCobro('sesion-1', DTO_BASE, USER_MOZO)).rejects.toThrow(
          new ConflictException(MENSAJE_OPERACION_SIMULTANEA),
        )
        expect(mockPrisma.$transaction).toHaveBeenCalledTimes(2)
        expect(mockGateway.emitSesionCobrada).not.toHaveBeenCalled()
      })

      it('otro error de Prisma pasa tal cual', async () => {
        const p2002 = new Prisma.PrismaClientKnownRequestError('único', { code: 'P2002', clientVersion: 'test' })
        mockPrisma.$transaction.mockRejectedValue(p2002)

        await expect(service.registrarCobro('sesion-1', DTO_BASE, USER_MOZO)).rejects.toBe(p2002)
      })
    })

    // De SCRUM-27 (main). Los dos casos que lo acompañaban —sesión inexistente y sesión ya cerrada— ya están arriba,
    // con las cuentas de `acceso-de-test` en lugar del `USER_MOZO` del JWT legacy, que la Fase 4 retiró.
    it('los pagos rechazados no se tocan: no cuentan como cobrados, no se cancelan ni se reutilizan', async () => {
      // Arrange: la tabla de pagos de la sesión tiene un MP rechazado, un efectivo rechazado y un MP pendiente viejo.
      // findMany y findFirst filtran esa tabla con el `where` que recibe, como lo haría la base.
      const pagos = [
        { id: 'mp-rechazado', monto: 400, metodo: 'mercadopago', estado: 'rechazado', createdAt: hace(20) },
        { id: 'ef-rechazado', monto: 500, metodo: 'efectivo', estado: 'rechazado', createdAt: hace(15) },
        { id: 'mp-viejo', monto: 300, metodo: 'mercadopago', estado: ESTADO_PAGO_PENDIENTE, createdAt: hace(11) },
      ]
      const coincide = (where: Record<string, unknown>) => (p: Record<string, unknown>) =>
        Object.entries(where).every(([campo, valor]) => campo === 'sesionId' || p[campo] === valor)
      mockDivision.calcularTotalSesion.mockResolvedValue(1000)
      tx.pago.findMany.mockImplementation(({ where }) => Promise.resolve(pagos.filter(coincide(where))))
      tx.pago.findFirst.mockImplementation(({ where }) => Promise.resolve(pagos.find(coincide(where)) ?? null))
      tx.pago.updateMany.mockResolvedValue({ count: 1 })
      tx.pago.create.mockImplementation(({ data }) => {
        pagos.push({ id: 'pago-nuevo', ...data })
        return Promise.resolve({ id: 'pago-nuevo' })
      })

      // Act
      const result = await service.registrarCobro('sesion-1', DTO_BASE, CUENTAS.MOZO)

      // Assert
      expect(tx.pago.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['mp-viejo'] } },
        data: { estado: ESTADO_PAGO_CANCELADO },
      })
      expect(tx.pago.update).not.toHaveBeenCalled()
      expect(tx.pago.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ monto: 1000, estado: ESTADO_PAGO_APROBADO }) }),
      )
      expect(result).toEqual({ ok: true })
    })
  })
})
