import * as request from 'supertest'
import { ConflictException, INestApplication, NotFoundException, ValidationPipe } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { MembresiaGuard } from '../auth/guards/membresia.guard'
import { SessionAuthGuard } from '../auth/guards/session-auth.guard'
import { SupabaseAuthGuard } from '../auth/guards/supabase-auth.guard'
import { SessionsController } from './sessions.controller'
import { SessionsService } from './sessions.service'

// `POST /sessions/open` es público (el comensal todavía no tiene sesión). Acá se prueba lo que pone el controller y
// la validación del body (con el mismo ValidationPipe que main.ts): que `restauranteId` pase junto con `tableCode` y
// que el 409 del servicio llegue como 409. La lógica de la mesa se prueba en sessions.service.spec.
describe('POST /sessions/open', () => {
  let app: INestApplication
  const mockSessions = { open: jest.fn() }
  const SESION = { sesionId: 'ses-1', mesaId: 'mesa-1', restauranteId: 'rest-1', jwt: 'jwt', numeroMesa: '5' }
  const permitir = { canActivate: () => true }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [SessionsController],
      providers: [{ provide: SessionsService, useValue: mockSessions }],
    })
      // Los guards de los demás endpoints del controller no se usan acá.
      .overrideGuard(SupabaseAuthGuard).useValue(permitir)
      .overrideGuard(MembresiaGuard).useValue(permitir)
      .overrideGuard(SessionAuthGuard).useValue(permitir)
      .compile()

    app = moduleRef.createNestApplication()
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }))
    await app.init()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(() => {
    jest.clearAllMocks()
    mockSessions.open.mockResolvedValue(SESION)
  })

  const abrir = (body: unknown) => request(app.getHttpServer()).post('/sessions/open').send(body as object)

  it('es público: responde sin iniciar sesión', async () => {
    const res = await abrir({ tableCode: 'qr-1' })

    expect(res.status).toBe(200)
    expect(res.body).toEqual(SESION)
    expect(mockSessions.open).toHaveBeenCalledWith({ tableCode: 'qr-1' }, undefined, expect.any(String))
  })

  it('el código del QR y el restaurante elegido llegan juntos al servicio (D11)', async () => {
    const res = await abrir({ tableCode: 'qr-1', restauranteId: 'rest-1' })

    expect(res.status).toBe(200)
    expect(mockSessions.open).toHaveBeenCalledWith({ tableCode: 'qr-1', restauranteId: 'rest-1' }, undefined, expect.any(String))
  })

  it('el PIN llega con el restaurante', async () => {
    const res = await abrir({ pin: '4821', restauranteId: 'rest-1' })

    expect(res.status).toBe(200)
    expect(mockSessions.open).toHaveBeenCalledWith({ pin: '4821', restauranteId: 'rest-1' }, undefined, expect.any(String))
  })

  it('el código de sesión del modo seguro sigue pasando', async () => {
    await abrir({ tableCode: 'qr-1', restauranteId: 'rest-1', codigoSesion: '042' })

    expect(mockSessions.open).toHaveBeenCalledWith({ tableCode: 'qr-1', restauranteId: 'rest-1', codigoSesion: '042' }, undefined, expect.any(String))
  })

  it('le pasa al servicio el header de autorización (para reconocer al cliente que ya inició sesión)', async () => {
    await abrir({ tableCode: 'qr-1' }).set('Authorization', 'Bearer token-de-prueba')

    expect(mockSessions.open).toHaveBeenCalledWith({ tableCode: 'qr-1' }, 'Bearer token-de-prueba', expect.any(String))
  })

  it('un QR de otro restaurante (el servicio lanza conflicto) responde 409 con el mensaje', async () => {
    mockSessions.open.mockRejectedValue(new ConflictException('Ese QR no es de este restaurante'))

    const res = await abrir({ tableCode: 'qr-1', restauranteId: 'rest-2' })

    expect(res.status).toBe(409)
    expect(res.body.message).toBe('Ese QR no es de este restaurante')
  })

  it('una mesa que no existe responde 404', async () => {
    mockSessions.open.mockRejectedValue(new NotFoundException('Mesa no encontrada'))

    const res = await abrir({ pin: '0000', restauranteId: 'rest-1' })

    expect(res.status).toBe(404)
  })

  it('un campo que no es del DTO se descarta antes de llegar al servicio', async () => {
    await abrir({ tableCode: 'qr-1', restauranteId: 'rest-1', clienteId: 'otro-cliente', activo: true })

    expect(mockSessions.open).toHaveBeenCalledWith({ tableCode: 'qr-1', restauranteId: 'rest-1' }, undefined, expect.any(String))
  })

  it.each([
    ['tableCode', { tableCode: 123 }],
    ['restauranteId', { tableCode: 'qr-1', restauranteId: 42 }],
    ['pin', { pin: 4821, restauranteId: 'rest-1' }],
  ])('un %s que no es texto da 400 y no llega al servicio', async (_campo, body) => {
    const res = await abrir(body)

    expect(res.status).toBe(400)
    expect(mockSessions.open).not.toHaveBeenCalled()
  })
})

// B-43: el restaurante y los demás campos eran cualquier texto, sin largo máximo, y quedaban guardados en memoria
describe('POST /sessions/open: la forma de lo que llega (B-43)', () => {
  let app: INestApplication
  const mockSessions = { open: jest.fn() }
  const permitir = { canActivate: () => true }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [SessionsController],
      providers: [{ provide: SessionsService, useValue: mockSessions }],
    })
      .overrideGuard(SupabaseAuthGuard).useValue(permitir)
      .overrideGuard(MembresiaGuard).useValue(permitir)
      .overrideGuard(SessionAuthGuard).useValue(permitir)
      .compile()
    app = moduleRef.createNestApplication()
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }))
    await app.init()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(() => {
    jest.clearAllMocks()
    mockSessions.open.mockResolvedValue({})
  })

  const abrir = (body: object) => request(app.getHttpServer()).post('/sessions/open').send(body)

  it('le pasa al servicio la IP de quien pide', async () => {
    await abrir({ tableCode: 'qr-1' })

    expect(mockSessions.open).toHaveBeenCalledWith({ tableCode: 'qr-1' }, undefined, expect.stringMatching(/127\.0\.0\.1|::1/))
  })

  it.each([
    ['un restaurante de 65 caracteres', { restauranteId: 'a'.repeat(65), pin: '1234' }],
    ['un restaurante con otros signos', { restauranteId: 'rest 1;', pin: '1234' }],
    ['un PIN larguísimo', { restauranteId: 'rest-1', pin: '1'.repeat(11) }],
    ['un código de sesión larguísimo', { tableCode: 'qr-1', codigoSesion: '1'.repeat(11) }],
    ['un QR de más de 128 caracteres', { tableCode: 'q'.repeat(129) }],
  ])('%s responde 400 y no llega al servicio', async (_caso, body) => {
    const res = await abrir(body)

    expect(res.status).toBe(400)
    expect(mockSessions.open).not.toHaveBeenCalled()
  })

  it.each([['r-001'], ['0b1c3c1e-9a5e-4a1e-8f3f-2c9a1d2b3c4d']])('un restaurante "%s" (también los ids viejos) pasa', async (restauranteId) => {
    expect((await abrir({ restauranteId, pin: '1234' })).status).toBe(200)
  })
})
