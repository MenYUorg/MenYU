import { BadRequestException, Logger, ServiceUnavailableException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { Test } from '@nestjs/testing'
import { CryptoService } from '../common/crypto.service'
import { PrismaService } from '../prisma/prisma.service'
import {
  ESPERA_TRAS_FALLO_MS,
  MARGEN_DE_RENOVACION_MS,
  MercadoPagoOAuthService,
  TIMEOUT_DE_LA_TRANSACCION_MS,
  TIMEOUT_DEL_FETCH_MS,
} from './mercado-pago-oauth.service'

// El access token de Mercado Pago de un restaurante, guardado cifrado. Prisma y el cifrado son dobles
// (CryptoService se prueba aparte).
describe('MercadoPagoOAuthService', () => {
  const tx = { $queryRaw: jest.fn(), restaurante: { update: jest.fn() } }
  const prisma = {
    restaurante: { findUnique: jest.fn() },
    $transaction: jest.fn((fn: (t: typeof tx) => unknown, _opciones?: unknown) => fn(tx)),
  }
  const crypto = {
    decrypt: jest.fn((texto: string) => texto.replace(/^cifrado\((.*)\)$/, '$1')),
    encrypt: jest.fn((texto: string) => `cifrado(${texto})`),
  }
  let service: MercadoPagoOAuthService

  beforeEach(async () => {
    jest.clearAllMocks()
    const moduleRef = await Test.createTestingModule({
      providers: [
        MercadoPagoOAuthService,
        { provide: PrismaService, useValue: prisma },
        { provide: CryptoService, useValue: crypto },
        { provide: JwtService, useValue: {} },
      ],
    }).compile()
    service = moduleRef.get(MercadoPagoOAuthService)
  })

  describe('getAccessTokenDecrypted', () => {
    it('devuelve el access token del restaurante descifrado', async () => {
      // Arrange
      prisma.restaurante.findUnique.mockResolvedValue({ mpAccessToken: 'cifrado(APP_USR-acceso)' })

      // Act
      const token = await service.getAccessTokenDecrypted('rest-1')

      // Assert
      expect(token).toBe('APP_USR-acceso')
      expect(prisma.restaurante.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'rest-1' } }))
    })

    it.each([
      ['no tiene token', { mpAccessToken: null }],
      ['no existe', null],
    ])('si el restaurante %s responde 400', async (_, restaurante) => {
      // Arrange
      prisma.restaurante.findUnique.mockResolvedValue(restaurante)

      // Act + Assert
      await expect(service.getAccessTokenDecrypted('rest-1')).rejects.toThrow(
        new BadRequestException('Este restaurante no tiene Mercado Pago conectado'),
      )
      expect(crypto.decrypt).not.toHaveBeenCalled()
    })
  })

  // DT-05: se renueva con 14 días de margen, con el restaurante bloqueado, y solo invalid_grant desconecta.
  describe('renovación del access token', () => {
    const DIA = 24 * 60 * 60 * 1000
    const respuesta = (status: number, cuerpo: unknown) =>
      ({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(cuerpo) }) as Response
    const porVencer = {
      mpAccessToken: 'cifrado(viejo)',
      mpRefreshToken: 'cifrado(refresh-viejo)',
      mpTokenExpiresAt: new Date(Date.now() + 10 * DIA),
    }
    const filaBloqueada = (vence: Date | null, access: string | null = 'cifrado(viejo)') => [
      { mp_access_token: access, mp_refresh_token: 'cifrado(refresh-viejo)', mp_token_expires_at: vence },
    ]
    let fetchFalso: jest.SpyInstance
    let logError: jest.SpyInstance

    beforeEach(() => {
      fetchFalso = jest.spyOn(global, 'fetch')
      logError = jest.spyOn(Logger.prototype, 'error').mockImplementation()
      process.env.MP_CLIENT_ID = 'client-id'
      process.env.MP_CLIENT_SECRET = 'client-secret'
    })
    afterEach(() => jest.restoreAllMocks())

    it('con más de 14 días de vida no renueva ni abre una transacción', async () => {
      prisma.restaurante.findUnique.mockResolvedValue({
        ...porVencer,
        mpTokenExpiresAt: new Date(Date.now() + MARGEN_DE_RENOVACION_MS + DIA),
      })

      await expect(service.getAccessTokenDecrypted('rest-1')).resolves.toBe('viejo')

      expect(prisma.$transaction).not.toHaveBeenCalled()
      expect(fetchFalso).not.toHaveBeenCalled()
    })

    it('por vencer: renueva con el refresh token, guarda el access y el refresh nuevos y devuelve el nuevo', async () => {
      prisma.restaurante.findUnique.mockResolvedValue(porVencer)
      tx.$queryRaw.mockResolvedValue(filaBloqueada(porVencer.mpTokenExpiresAt))
      fetchFalso.mockResolvedValue(
        respuesta(200, { access_token: 'nuevo', refresh_token: 'refresh-nuevo', expires_in: 15552000 }),
      )

      await expect(service.getAccessTokenDecrypted('rest-1')).resolves.toBe('nuevo')

      const [url, init] = fetchFalso.mock.calls[0] as [string, RequestInit]
      expect(url).toBe('https://api.mercadopago.com/oauth/token')
      expect(JSON.parse(init.body as string)).toEqual({
        client_id: 'client-id',
        client_secret: 'client-secret',
        grant_type: 'refresh_token',
        refresh_token: 'refresh-viejo',
      })
      const datos = tx.restaurante.update.mock.calls[0][0].data
      expect(datos).toMatchObject({ mpAccessToken: 'cifrado(nuevo)', mpRefreshToken: 'cifrado(refresh-nuevo)' })
      expect(datos.mpTokenExpiresAt.getTime()).toBeGreaterThan(Date.now() + 179 * DIA)
    })

    it('el timeout del fetch es menor que el de la transacción, y los dos son explícitos', async () => {
      prisma.restaurante.findUnique.mockResolvedValue(porVencer)
      tx.$queryRaw.mockResolvedValue(filaBloqueada(porVencer.mpTokenExpiresAt))
      fetchFalso.mockResolvedValue(respuesta(200, { access_token: 'n', refresh_token: 'r', expires_in: 1000 }))

      await service.getAccessTokenDecrypted('rest-1')

      expect(TIMEOUT_DEL_FETCH_MS).toBeLessThan(TIMEOUT_DE_LA_TRANSACCION_MS)
      expect(prisma.$transaction).toHaveBeenCalledWith(
        expect.any(Function),
        expect.objectContaining({ timeout: TIMEOUT_DE_LA_TRANSACCION_MS }),
      )
      expect((fetchFalso.mock.calls[0][1] as RequestInit).signal).toBeInstanceOf(AbortSignal)
    })

    it('si otro proceso lo renovó mientras esperaba el bloqueo, usa ese token y no llama a Mercado Pago', async () => {
      prisma.restaurante.findUnique.mockResolvedValue(porVencer)
      tx.$queryRaw.mockResolvedValue(filaBloqueada(new Date(Date.now() + 170 * DIA), 'cifrado(ya-renovado)'))

      await expect(service.getAccessTokenDecrypted('rest-1')).resolves.toBe('ya-renovado')

      expect(fetchFalso).not.toHaveBeenCalled()
      expect(tx.restaurante.update).not.toHaveBeenCalled()
    })

    it('invalid_grant desconecta al restaurante (borra los tokens) y responde 400', async () => {
      prisma.restaurante.findUnique.mockResolvedValue(porVencer)
      tx.$queryRaw.mockResolvedValue(filaBloqueada(porVencer.mpTokenExpiresAt))
      fetchFalso.mockResolvedValue(respuesta(400, { error: 'invalid_grant' }))

      await expect(service.getAccessTokenDecrypted('rest-1')).rejects.toThrow(
        new BadRequestException('Este restaurante no tiene Mercado Pago conectado'),
      )

      expect(tx.restaurante.update).toHaveBeenCalledWith({
        where: { id: 'rest-1' },
        data: { mpAccessToken: null, mpRefreshToken: null, mpUserId: null, mpTokenExpiresAt: null, mpDesconectadoEn: expect.any(Date) },
      })
      expect(logError).toHaveBeenCalledWith(expect.stringContaining('invalid_grant'))
    })

    it.each([401, 403])(
      'un %i no toca los tokens (puede ser el client_secret): loguea error y sigue con el token vigente',
      async (status) => {
        prisma.restaurante.findUnique.mockResolvedValue(porVencer)
        tx.$queryRaw.mockResolvedValue(filaBloqueada(porVencer.mpTokenExpiresAt))
        fetchFalso.mockResolvedValue(respuesta(status, { message: 'invalid client', error: 'unauthorized' }))

        await expect(service.getAccessTokenDecrypted('rest-1')).resolves.toBe('viejo')

        expect(tx.restaurante.update).not.toHaveBeenCalled()
        expect(logError).toHaveBeenCalledWith(expect.stringContaining('MP_CLIENT_SECRET'))
      },
    )

    it.each([
      ['un 500', () => fetchFalso.mockResolvedValue(respuesta(500, {}))],
      ['un 429', () => fetchFalso.mockResolvedValue(respuesta(429, { error: 'local_rate_limited' }))],
      ['un timeout', () => fetchFalso.mockRejectedValue(Object.assign(new Error('timeout'), { name: 'TimeoutError' }))],
      ['una respuesta sin tokens', () => fetchFalso.mockResolvedValue(respuesta(200, { access_token: 'x' }))],
      [
        'una respuesta que no es JSON',
        () => fetchFalso.mockResolvedValue({ ok: false, status: 502, json: () => Promise.reject(new Error('html')) } as Response),
      ],
    ])('%s no desconecta: no escribe y sigue con el token que todavía vale', async (_, preparar) => {
      prisma.restaurante.findUnique.mockResolvedValue(porVencer)
      tx.$queryRaw.mockResolvedValue(filaBloqueada(porVencer.mpTokenExpiresAt))
      preparar()

      await expect(service.getAccessTokenDecrypted('rest-1')).resolves.toBe('viejo')

      expect(tx.restaurante.update).not.toHaveBeenCalled()
      expect(logError).toHaveBeenCalled()
    })

    it('con el token ya vencido y la renovación caída responde 503, sin desconectar', async () => {
      const vencido = new Date(Date.now() - DIA)
      prisma.restaurante.findUnique.mockResolvedValue({ ...porVencer, mpTokenExpiresAt: vencido })
      tx.$queryRaw.mockResolvedValue(filaBloqueada(vencido))
      fetchFalso.mockResolvedValue(respuesta(500, {}))

      await expect(service.getAccessTokenDecrypted('rest-1')).rejects.toThrow(ServiceUnavailableException)

      expect(tx.restaurante.update).not.toHaveBeenCalled()
    })

    it('tras una falla no vuelve a llamar a Mercado Pago hasta pasada la espera', async () => {
      prisma.restaurante.findUnique.mockResolvedValue(porVencer)
      tx.$queryRaw.mockResolvedValue(filaBloqueada(porVencer.mpTokenExpiresAt))
      fetchFalso.mockResolvedValue(respuesta(500, {}))
      const ahora = Date.now()
      const reloj = jest.spyOn(Date, 'now').mockReturnValue(ahora)

      await service.getAccessTokenDecrypted('rest-1')
      await expect(service.getAccessTokenDecrypted('rest-1')).resolves.toBe('viejo')
      expect(fetchFalso).toHaveBeenCalledTimes(1)

      reloj.mockReturnValue(ahora + ESPERA_TRAS_FALLO_MS + 1)
      await service.getAccessTokenDecrypted('rest-1')
      expect(fetchFalso).toHaveBeenCalledTimes(2)
    })

    it('la espera tras una falla es por restaurante: otro restaurante sí intenta', async () => {
      prisma.restaurante.findUnique.mockResolvedValue(porVencer)
      tx.$queryRaw.mockResolvedValue(filaBloqueada(porVencer.mpTokenExpiresAt))
      fetchFalso.mockResolvedValue(respuesta(500, {}))

      await service.getAccessTokenDecrypted('rest-1')
      await service.getAccessTokenDecrypted('rest-2')

      expect(fetchFalso).toHaveBeenCalledTimes(2)
    })

    it('no loguea tokens ni el cuerpo de la respuesta', async () => {
      prisma.restaurante.findUnique.mockResolvedValue(porVencer)
      tx.$queryRaw.mockResolvedValue(filaBloqueada(porVencer.mpTokenExpiresAt))
      fetchFalso.mockResolvedValue(respuesta(403, { message: 'secreto-del-cuerpo', error: 'forbidden' }))

      await service.getAccessTokenDecrypted('rest-1')

      const registrado = JSON.stringify(logError.mock.calls)
      expect(registrado).not.toContain('refresh-viejo')
      expect(registrado).not.toContain('secreto-del-cuerpo')
    })
  })
})
