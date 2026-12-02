import { Logger } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { UsuarioAutenticado } from '../auth/supabase/usuario-autenticado'
import { CryptoService } from '../common/crypto.service'
import { PrismaService } from '../prisma/prisma.service'
import { AppDeEndpoints, CUENTAS, crearAppDeEndpoints, MUNDO, SIN_USUARIO } from '../test/app-endpoints'
import { MercadoPagoOAuthController } from './mercado-pago-oauth.controller'
import { MercadoPagoOAuthService } from './mercado-pago-oauth.service'

// Conectar la cuenta de Mercado Pago de un restaurante, de punta a punta por HTTP: el service y el state firmado son
// reales; la cuenta de Supabase, Prisma, el cifrado y el intercambio del código con Mercado Pago son dobles.
describe('conexión de la cuenta de Mercado Pago', () => {
  const entorno = process.env
  const fetchOriginal = global.fetch
  const SECRETO = 'secreto-de-test'
  const REST = MUNDO.REST_1
  const prisma = { restaurante: { update: jest.fn(), findUnique: jest.fn() } }
  const crypto = { encrypt: jest.fn((t: string) => `cifrado(${t})`), decrypt: jest.fn() }
  const fetchMock = jest.fn()
  const jwtDeLogin = new JwtService({ secret: SECRETO })
  let api: AppDeEndpoints

  const conectar = (cuenta?: UsuarioAutenticado | typeof SIN_USUARIO) =>
    api.pedir('get', '/payments/mercadopago/oauth/conectar', { cuenta, query: { restauranteId: REST } })
  const callback = (state: string) => api.pedir('get', '/payments/mercadopago/oauth/callback', { query: { code: 'codigo-oauth', state } })

  /** El state que el servidor pone en la URL de autorización. */
  const stateEmitido = async () => {
    const res = await conectar(CUENTAS.OWNER_A)
    return new URL(res.body.url as string).searchParams.get('state') as string
  }

  beforeAll(async () => {
    process.env = {
      ...entorno,
      JWT_SECRET: SECRETO,
      MP_CLIENT_ID: 'cliente-123',
      MP_CLIENT_SECRET: 'secreto-mp',
      BASE_URL: 'https://api.menyu.test',
      FRONTEND_ADMIN_URL: 'https://admin.menyu.test',
    }
    api = await crearAppDeEndpoints(MercadoPagoOAuthController, [
      MercadoPagoOAuthService,
      { provide: PrismaService, useValue: prisma },
      { provide: CryptoService, useValue: crypto },
    ])
  })

  afterAll(async () => {
    await api.cerrar()
    process.env = entorno
  })

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = fetchMock as unknown as typeof fetch
    fetchMock.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ access_token: 'APP_USR-acceso', refresh_token: 'TG-refresco', user_id: 1, expires_in: 3600 }),
    })
    prisma.restaurante.update.mockResolvedValue({})
  })

  afterEach(() => {
    global.fetch = fetchOriginal
    jest.restoreAllMocks()
  })

  describe('conectar (solo el OWNER: define a qué cuenta va la plata)', () => {
    it('sin token responde 401, y una cuenta de Supabase sin Usuario 403', async () => {
      expect((await conectar()).status).toBe(401)
      expect((await conectar(SIN_USUARIO)).status).toBe(403)
    })

    it.each([
      ['el OWNER de la marca', CUENTAS.OWNER_A],
    ])('%s recibe la URL de autorización, con un state que no es el id del restaurante y lleva su cuenta', async (_caso, cuenta) => {
      const res = await conectar(cuenta)

      expect(res.status).toBe(200)
      const url = new URL(res.body.url as string)
      expect(url.origin + url.pathname).toBe('https://auth.mercadopago.com/authorization')
      expect(url.searchParams.get('redirect_uri')).toBe('https://api.menyu.test/payments/mercadopago/oauth/callback')
      const state = url.searchParams.get('state') as string
      expect(state).not.toBe(REST)
      const datos = jwtDeLogin.verify(state, { secret: `${SECRETO}:mp-oauth-state`, audience: 'mp-oauth-state' })
      expect(datos).toMatchObject({ restauranteId: REST, usuarioId: cuenta.id })
    })

    it.each([
      ['el GERENTE del restaurante (ve el estado, pero no conecta)', CUENTAS.GERENTE],
      ['el OWNER de otra marca', CUENTAS.OWNER_B],
      ['el MOZO', CUENTAS.MOZO],
      ['ROOT (no es un bypass)', CUENTAS.ROOT],
    ])('%s recibe 403 y no se genera ninguna URL', async (_caso, cuenta) => {
      const res = await conectar(cuenta)

      expect(res.status).toBe(403)
      expect(res.body.url).toBeUndefined()
    })
  })

  describe('estado (OWNER o GERENTE del restaurante)', () => {
    const estado = (cuenta?: UsuarioAutenticado | typeof SIN_USUARIO) =>
      api.pedir('get', '/payments/mercadopago/oauth/estado', { cuenta, query: { restauranteId: REST } })
    const VENCE = new Date('2027-05-23T12:00:00.000Z')
    const DESCONECTADO = new Date('2026-11-20T10:00:00.000Z')

    it('sin token responde 401, y una cuenta de Supabase sin Usuario 403', async () => {
      expect((await estado()).status).toBe(401)
      expect((await estado(SIN_USUARIO)).status).toBe(403)
    })

    it.each([
      ['el OWNER de otra marca', CUENTAS.OWNER_B],
      ['el MOZO', CUENTAS.MOZO],
      ['ROOT (no es un bypass)', CUENTAS.ROOT],
    ])('%s recibe 403 y no se lee nada', async (_caso, cuenta) => {
      const res = await estado(cuenta)

      expect(res.status).toBe(403)
      expect(prisma.restaurante.findUnique).not.toHaveBeenCalled()
    })

    it.each([
      ['el OWNER de la marca', CUENTAS.OWNER_A],
      ['el GERENTE del restaurante', CUENTAS.GERENTE],
    ])('%s ve el estado, sin ningún token ni campo mp_*', async (_caso, cuenta) => {
      prisma.restaurante.findUnique.mockResolvedValue({ mpAccessToken: 'cifrado(secreto)', mpTokenExpiresAt: VENCE, mpDesconectadoEn: null })

      const res = await estado(cuenta)

      expect(res.status).toBe(200)
      expect(res.body).toEqual({ conectado: true, venceEn: VENCE.toISOString(), desconectadoEn: null })
      expect(JSON.stringify(res.body)).not.toContain('secreto')
      expect(prisma.restaurante.findUnique).toHaveBeenCalledWith({
        where: { id: REST },
        select: { mpAccessToken: true, mpTokenExpiresAt: true, mpDesconectadoEn: true },
      })
    })

    it('nunca conectó: conectado false y sin fechas', async () => {
      prisma.restaurante.findUnique.mockResolvedValue({ mpAccessToken: null, mpTokenExpiresAt: null, mpDesconectadoEn: null })

      expect((await estado(CUENTAS.OWNER_A)).body).toEqual({ conectado: false, venceEn: null, desconectadoEn: null })
    })

    it('se desconectó: conectado false y desde cuándo', async () => {
      prisma.restaurante.findUnique.mockResolvedValue({ mpAccessToken: null, mpTokenExpiresAt: null, mpDesconectadoEn: DESCONECTADO })

      expect((await estado(CUENTAS.GERENTE)).body).toEqual({ conectado: false, venceEn: null, desconectadoEn: DESCONECTADO.toISOString() })
    })
  })

  describe('sin JWT_SECRET', () => {
    beforeEach(() => {
      delete process.env.JWT_SECRET
    })
    afterEach(() => {
      process.env.JWT_SECRET = SECRETO
    })

    it('iniciar la conexión falla: no se arma una URL con un state firmado con una clave por defecto', async () => {
      const res = await conectar(CUENTAS.OWNER_A)

      expect(res.status).toBe(500)
      expect(res.body.url).toBeUndefined()
    })

    it('el callback rechaza un state firmado con "undefined:mp-oauth-state": no llama a MP ni guarda nada', async () => {
      const stateFalsificado = jwtDeLogin.sign(
        { restauranteId: REST, usuarioId: CUENTAS.OWNER_A.id },
        { secret: 'undefined:mp-oauth-state', audience: 'mp-oauth-state', expiresIn: '10m' },
      )

      const res = await callback(stateFalsificado)

      expect(res.status).toBe(302)
      expect(res.headers['location']).toBe('https://admin.menyu.test/admin/mercado-pago?mp=error&motivo=fallo')
      expect(fetchMock).not.toHaveBeenCalled()
      expect(prisma.restaurante.update).not.toHaveBeenCalled()
    })
  })

  describe('callback', () => {
    it('con el state que emitió el servidor guarda la cuenta en ese restaurante y vuelve al admin', async () => {
      const state = await stateEmitido()

      const res = await callback(state)

      expect(res.status).toBe(302)
      expect(res.headers['location']).toBe('https://admin.menyu.test/admin/mercado-pago?mp=conectado')
      expect(prisma.restaurante.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: REST } }))
    })

    it('al reconectar borra la fecha de desconexión', async () => {
      await callback(await stateEmitido())

      expect(prisma.restaurante.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ mpDesconectadoEn: null }) }),
      )
    })

    it('si el vendedor cancela en Mercado Pago (sin code, error=access_denied) vuelve con motivo=cancelado y no llama a MP', async () => {
      const res = await api.pedir('get', '/payments/mercadopago/oauth/callback', {
        query: { error: 'access_denied', error_description: 'texto de Mercado Pago', state: await stateEmitido() },
      })

      expect(res.status).toBe(302)
      expect(res.headers['location']).toBe('https://admin.menyu.test/admin/mercado-pago?mp=error&motivo=cancelado')
      expect(fetchMock).not.toHaveBeenCalled()
      expect(prisma.restaurante.update).not.toHaveBeenCalled()
    })

    it('sin code y sin error vuelve con motivo=fallo', async () => {
      const res = await api.pedir('get', '/payments/mercadopago/oauth/callback', { query: { state: await stateEmitido() } })

      expect(res.headers['location']).toBe('https://admin.menyu.test/admin/mercado-pago?mp=error&motivo=fallo')
      expect(prisma.restaurante.update).not.toHaveBeenCalled()
    })

    it('si Mercado Pago rechaza el código vuelve con motivo=fallo, sin el mensaje de Mercado Pago, y no guarda nada', async () => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation()
      fetchMock.mockResolvedValue({ ok: false, status: 400, json: () => Promise.resolve({ message: 'MENSAJE-SECRETO-DE-MP' }) })

      const res = await callback(await stateEmitido())

      expect(res.status).toBe(302)
      expect(res.headers['location']).toBe('https://admin.menyu.test/admin/mercado-pago?mp=error&motivo=fallo')
      expect(res.headers['location']).not.toContain('SECRETO')
      expect(prisma.restaurante.update).not.toHaveBeenCalled()
    })

    it('loguea el scope que devuelve Mercado Pago y el restaurante, sin ningún token', async () => {
      const log = jest.spyOn(Logger.prototype, 'log').mockImplementation()
      fetchMock.mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            access_token: 'APP_USR-acceso',
            refresh_token: 'TG-refresco',
            user_id: 1,
            expires_in: 3600,
            scope: 'read write offline_access',
          }),
      })

      await callback(await stateEmitido())

      expect(log).toHaveBeenCalledWith(`conexión de Mercado Pago: restaurante ${REST}, scope="read write offline_access"`)
      const registrado = JSON.stringify(log.mock.calls)
      expect(registrado).not.toContain('APP_USR-acceso')
      expect(registrado).not.toContain('TG-refresco')
    })

    it('si Mercado Pago no devuelve scope, el log lo dice', async () => {
      const log = jest.spyOn(Logger.prototype, 'log').mockImplementation()

      await callback(await stateEmitido())

      expect(log).toHaveBeenCalledWith(`conexión de Mercado Pago: restaurante ${REST}, scope="sin-scope"`)
    })

    it.each([
      ['el id del restaurante', () => REST],
      ['un JWT de login', () => jwtDeLogin.sign({ sub: 'owner-1', tipo: 'admin', rol: 'OWNER' })],
      ['un JWT firmado con la clave de login y los datos del restaurante', () => jwtDeLogin.sign({ restauranteId: REST, usuarioId: 'u-1' })],
    ])('con %s como state vuelve con motivo=fallo y no guarda nada', async (_, state) => {
      const res = await callback(state())

      expect(res.status).toBe(302)
      expect(res.headers['location']).toBe('https://admin.menyu.test/admin/mercado-pago?mp=error&motivo=fallo')
      expect(fetchMock).not.toHaveBeenCalled()
      expect(prisma.restaurante.update).not.toHaveBeenCalled()
    })

    it('con un state vencido (más de 10 minutos) vuelve con motivo=fallo y no guarda nada', async () => {
      const state = await stateEmitido()
      const ahora = Date.now()
      jest.spyOn(Date, 'now').mockReturnValue(ahora + 11 * 60 * 1000)

      const res = await callback(state)

      expect(res.status).toBe(302)
      expect(prisma.restaurante.update).not.toHaveBeenCalled()
    })
  })
})
