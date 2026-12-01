import { CryptoService } from '../common/crypto.service'
import { PrismaService } from '../prisma/prisma.service'
import { AppE2e, crearAppE2e } from '../test/app-e2e'
import { FixtureDeCaja, marcadorDeLaCorrida } from '../test/fixture-de-caja'
import { MercadoPagoOAuthService } from './mercado-pago-oauth.service'

// DT-05 contra Postgres: la renovación del access token con el bloqueo `FOR UPDATE` de verdad. Mercado Pago no se
// llama nunca: `fetch` es un doble que se comporta como MP (el refresh token rota y el viejo deja de servir).

const DIA = 24 * 60 * 60 * 1000
const SIMULTANEOS = 6

describe('Renovación del token de Mercado Pago contra Postgres (e2e, DT-05)', () => {
  let api: AppE2e
  let prisma: PrismaService
  let fx: FixtureDeCaja
  let oauth: MercadoPagoOAuthService
  let crypto: CryptoService
  let marcaId = ''

  // Lo que MP tiene registrado: el único refresh token que sirve.
  let refreshVigente = ''
  let llamadasAMp = 0
  let demoraDeMp = 0

  const fetchOriginal = global.fetch

  beforeAll(async () => {
    api = await crearAppE2e()
    prisma = api.prisma
    oauth = api.obtener(MercadoPagoOAuthService)
    crypto = api.obtener(CryptoService)
    fx = new FixtureDeCaja(prisma, marcadorDeLaCorrida('mp-renovacion'))
    marcaId = await fx.marca()
    process.env.MP_CLIENT_ID = 'client-id'
    process.env.MP_CLIENT_SECRET = 'client-secret'
  })

  afterAll(async () => {
    global.fetch = fetchOriginal
    try {
      if (fx) await fx.limpiar()
    } finally {
      if (api) await api.cerrar()
    }
  })

  /** Un restaurante conectado, con el token que vence en `diasDeVida` días. */
  async function restauranteConectado(diasDeVida: number) {
    const id = await fx.restaurante(marcaId)
    refreshVigente = 'refresh-1'
    await prisma.restaurante.update({
      where: { id },
      data: {
        mpAccessToken: crypto.encrypt('access-1'),
        mpRefreshToken: crypto.encrypt(refreshVigente),
        mpUserId: '123',
        mpTokenExpiresAt: new Date(Date.now() + diasDeVida * DIA),
      },
    })
    return id
  }

  const respuesta = (status: number, cuerpo: unknown) =>
    ({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(cuerpo) }) as Response

  /** El `/oauth/token` de MP: rota el refresh token, y el que ya se usó da invalid_grant. */
  function mpRealista() {
    llamadasAMp = 0
    global.fetch = jest.fn(async (_url: unknown, init?: RequestInit) => {
      llamadasAMp++
      if (demoraDeMp) await new Promise((r) => setTimeout(r, demoraDeMp))
      const { refresh_token } = JSON.parse(String(init?.body)) as { refresh_token: string }
      if (refresh_token !== refreshVigente) return respuesta(400, { error: 'invalid_grant' })
      refreshVigente = `refresh-${llamadasAMp + 1}`
      return respuesta(200, { access_token: `access-${llamadasAMp + 1}`, refresh_token: refreshVigente, expires_in: 15552000 })
    }) as typeof fetch
  }

  const guardado = (id: string) => prisma.restaurante.findUniqueOrThrow({ where: { id } })

  it('1. con el token por vencer, muchos pedidos a la vez renuevan UNA sola vez y todos reciben el token nuevo', async () => {
    const id = await restauranteConectado(5)
    demoraDeMp = 150 // sin demora, el primero termina antes de que el resto pida el bloqueo y no prueba nada
    mpRealista()

    const tokens = await Promise.all(Array.from({ length: SIMULTANEOS }, () => oauth.getAccessTokenDecrypted(id)))

    expect(llamadasAMp).toBe(1)
    expect(new Set(tokens)).toEqual(new Set(['access-2']))
    const fila = await guardado(id)
    expect(crypto.decrypt(fila.mpAccessToken!)).toBe('access-2')
    expect(crypto.decrypt(fila.mpRefreshToken!)).toBe('refresh-2')
    expect(fila.mpTokenExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 179 * DIA)
  })

  it('2. renovado, los pedidos siguientes no llaman a Mercado Pago', async () => {
    const id = await restauranteConectado(5)
    demoraDeMp = 0
    mpRealista()
    await oauth.getAccessTokenDecrypted(id)

    await oauth.getAccessTokenDecrypted(id)
    await oauth.getAccessTokenDecrypted(id)

    expect(llamadasAMp).toBe(1)
  })

  it('3. invalid_grant deja al restaurante desconectado en la base', async () => {
    const id = await restauranteConectado(5)
    mpRealista()
    refreshVigente = 'otro-refresh' // MP ya no reconoce el que tenemos guardado

    await expect(oauth.getAccessTokenDecrypted(id)).rejects.toThrow('no tiene Mercado Pago conectado')

    const fila = await guardado(id)
    expect(fila).toMatchObject({ mpAccessToken: null, mpRefreshToken: null, mpUserId: null, mpTokenExpiresAt: null })
    expect(fila.mpDesconectadoEn).toBeInstanceOf(Date)
  })

  it('4. un 401 de Mercado Pago no toca los tokens guardados', async () => {
    const id = await restauranteConectado(5)
    const antes = await guardado(id)
    global.fetch = jest.fn(async () => respuesta(401, { error: 'unauthorized' })) as typeof fetch

    await expect(oauth.getAccessTokenDecrypted(id)).resolves.toBe('access-1')

    const despues = await guardado(id)
    expect(despues).toMatchObject({
      mpAccessToken: antes.mpAccessToken,
      mpRefreshToken: antes.mpRefreshToken,
      mpUserId: '123',
    })
    expect(despues.mpTokenExpiresAt).toEqual(antes.mpTokenExpiresAt)
  })

  it('5. la transacción suelta el bloqueo: después de una renovación que falló, la fila se puede escribir', async () => {
    const id = await restauranteConectado(5)
    global.fetch = jest.fn(async () => respuesta(500, {})) as typeof fetch
    await oauth.getAccessTokenDecrypted(id)

    await expect(prisma.restaurante.update({ where: { id }, data: { nombre: 'sigue editable' } })).resolves.toBeDefined()
  })
})
