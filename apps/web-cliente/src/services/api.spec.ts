import { cuentaDePrueba, sesionDeSupabase } from '../test/authClient'
import { alRechazarElToken, api, ApiError } from './api'

const fetchFalso = vi.fn()

/** Respuesta de `fetch` con ese código y ese cuerpo JSON. */
const respuesta = (status: number, cuerpo?: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: () => (cuerpo === undefined ? Promise.reject(new Error('sin cuerpo')) : Promise.resolve(cuerpo)) }) as Response

describe('api', () => {
  beforeEach(() => {
    fetchFalso.mockReset()
    vi.stubGlobal('fetch', fetchFalso)
  })

  afterEach(() => vi.unstubAllGlobals())

  describe('discovery.restaurante', () => {
    it('pide el restaurante por su id', async () => {
      fetchFalso.mockResolvedValue(respuesta(200, { restaurante: { id: 'abc' }, ofertas: [] }))

      const detalle = await api.discovery.restaurante('abc')

      expect(fetchFalso).toHaveBeenCalledTimes(1)
      expect(fetchFalso.mock.calls[0]?.[0]).toMatch(/\/discovery\/restaurantes\/abc$/)
      expect(fetchFalso.mock.calls[0]?.[1]).toMatchObject({ method: 'GET' })
      expect(detalle.restaurante.id).toBe('abc')
    })

    it('un id con caracteres raros (por ejemplo, el de un link mal escrito) no cambia la ruta pedida', async () => {
      fetchFalso.mockResolvedValue(respuesta(404, { message: 'Restaurante no encontrado' }))

      await expect(api.discovery.restaurante('a/b?c=d#e')).rejects.toBeInstanceOf(ApiError)

      expect(fetchFalso.mock.calls[0]?.[0]).toMatch(/\/discovery\/restaurantes\/a%2Fb%3Fc%3Dd%23e$/)
    })

    it('un 404 llega con su código y el mensaje del servidor', async () => {
      fetchFalso.mockResolvedValue(respuesta(404, { message: 'Restaurante no encontrado' }))

      await expect(api.discovery.restaurante('x')).rejects.toMatchObject({ status: 404, message: 'Restaurante no encontrado' })
    })
  })

  // B-28: un pedido con el token de la mesa que vuelve rechazado avisa, para mirar si la mesa sigue abierta
  describe('el token de la mesa rechazado', () => {
    const oyente = vi.fn()
    let dejar: () => void
    beforeEach(() => { oyente.mockReset(); dejar = alRechazarElToken(oyente) })
    afterEach(() => dejar())

    it.each([401, 403])('un %s avisa con ese token', async (status) => {
      fetchFalso.mockResolvedValue(respuesta(status, { message: 'no' }))

      await expect(api.orders.list('jwt-de-mesa')).rejects.toBeInstanceOf(ApiError)

      expect(oyente).toHaveBeenCalledWith('jwt-de-mesa')
    })

    it('un 400, un 500 o un 401 sin token no avisan', async () => {
      fetchFalso.mockResolvedValueOnce(respuesta(400)).mockResolvedValueOnce(respuesta(500)).mockResolvedValueOnce(respuesta(401))

      await expect(api.orders.list('jwt-de-mesa')).rejects.toBeInstanceOf(ApiError)
      await expect(api.orders.list('jwt-de-mesa')).rejects.toBeInstanceOf(ApiError)
      await expect(api.discovery.listar()).rejects.toBeInstanceOf(ApiError)

      expect(oyente).not.toHaveBeenCalled()
    })

    it('la consulta del estado de la sesión pide su ruta y no avisa (es la respuesta a ese aviso)', async () => {
      fetchFalso.mockResolvedValueOnce(respuesta(200, { activa: true })).mockResolvedValueOnce(respuesta(401))

      await expect(api.sessions.estado('jwt-de-mesa', 'ses-1')).resolves.toEqual({ activa: true })
      await expect(api.sessions.estado('jwt-de-mesa', 'ses-1')).rejects.toBeInstanceOf(ApiError)

      expect(fetchFalso.mock.calls[0]?.[0]).toMatch(/\/sesiones\/ses-1\/estado$/)
      expect(fetchFalso.mock.calls[0]?.[1]).toMatchObject({ method: 'GET', headers: { Authorization: 'Bearer jwt-de-mesa' } })
      expect(oyente).not.toHaveBeenCalled()
    })
  })

  describe('sessions.open', () => {
    const cuerpoEnviado = () => JSON.parse(fetchFalso.mock.calls[0]?.[1]?.body as string) as Record<string, unknown>

    it('el código del QR se manda como tableCode, junto con el restaurante elegido', async () => {
      fetchFalso.mockResolvedValue(respuesta(200, { sesionId: 's' }))

      await api.sessions.open({ qrToken: 'qr-1', restauranteId: 'rest-1' })

      expect(fetchFalso.mock.calls[0]?.[0]).toMatch(/\/sessions\/open$/)
      expect(fetchFalso.mock.calls[0]?.[1]).toMatchObject({ method: 'POST' })
      expect(cuerpoEnviado()).toEqual({ tableCode: 'qr-1', restauranteId: 'rest-1' })
    })

    it('el PIN se manda con el restaurante', async () => {
      fetchFalso.mockResolvedValue(respuesta(200, { sesionId: 's' }))

      await api.sessions.open({ pin: '4821', restauranteId: 'rest-1' })

      expect(cuerpoEnviado()).toEqual({ pin: '4821', restauranteId: 'rest-1' })
    })

    it('sin restaurante (el QR impreso de la mesa) no manda ninguno', async () => {
      fetchFalso.mockResolvedValue(respuesta(200, { sesionId: 's' }))

      await api.sessions.open({ qrToken: 'qr-1' })

      expect(cuerpoEnviado()).toEqual({ tableCode: 'qr-1' })
    })

    it('un 409 (el QR es de otro restaurante) llega con su código', async () => {
      fetchFalso.mockResolvedValue(respuesta(409, { message: 'Ese QR no es de este restaurante' }))

      await expect(api.sessions.open({ qrToken: 'qr-1', restauranteId: 'rest-2' })).rejects.toMatchObject({
        name: 'ApiError',
        status: 409,
        message: 'Ese QR no es de este restaurante',
      })
    })

    it('sin conexión el error no trae código', async () => {
      fetchFalso.mockRejectedValue(new TypeError('Failed to fetch'))

      const error: unknown = await api.sessions.open({ qrToken: 'qr-1' }).catch((e: unknown) => e)

      expect(error).toBeInstanceOf(TypeError)
      expect((error as { status?: unknown }).status).toBeUndefined()
    })

    describe('con o sin una cuenta iniciada', () => {
      const encabezadosEnviados = () => fetchFalso.mock.calls[0]?.[1]?.headers as Record<string, string>

      beforeEach(() => localStorage.clear())
      afterEach(() => localStorage.clear())

      it('con la cuenta iniciada manda su token, así la mesa queda a su nombre', async () => {
        cuentaDePrueba.session = sesionDeSupabase({ token: 'token-de-supabase' })
        fetchFalso.mockResolvedValue(respuesta(200, { sesionId: 's' }))

        await api.sessions.open({ qrToken: 'qr-1', restauranteId: 'rest-1' })

        expect(encabezadosEnviados()['Authorization']).toBe('Bearer token-de-supabase')
        expect(cuerpoEnviado()).toEqual({ tableCode: 'qr-1', restauranteId: 'rest-1' })
      })

      it('también lo manda al entrar con el PIN', async () => {
        cuentaDePrueba.session = sesionDeSupabase({ token: 'token-de-supabase' })
        fetchFalso.mockResolvedValue(respuesta(200, { sesionId: 's' }))

        await api.sessions.open({ pin: '4821', restauranteId: 'rest-1' })

        expect(encabezadosEnviados()['Authorization']).toBe('Bearer token-de-supabase')
      })

      it('sin cuenta no manda ningún token: se entra como invitado', async () => {
        fetchFalso.mockResolvedValue(respuesta(200, { sesionId: 's' }))

        await api.sessions.open({ qrToken: 'qr-1' })

        expect(encabezadosEnviados()).not.toHaveProperty('Authorization')
      })

      // El login de `/auth` se retiró en la Fase 5: su token ya no identifica a nadie, así que no se manda.
      it('un token del login anterior que quedó en el localStorage no se manda', async () => {
        localStorage.setItem('menyu_access_token', 'token.del.login.anterior')
        fetchFalso.mockResolvedValue(respuesta(200, { sesionId: 's' }))

        const resultado = await api.sessions.open({ qrToken: 'qr-1' })

        expect(encabezadosEnviados()).not.toHaveProperty('Authorization')
        expect(resultado).toEqual({ sesionId: 's' })
      })

      it('un error del servidor con la cuenta iniciada llega igual que sin ella', async () => {
        cuentaDePrueba.session = sesionDeSupabase()
        fetchFalso.mockResolvedValue(respuesta(404, { message: 'Mesa no encontrada' }))

        await expect(api.sessions.open({ qrToken: 'qr-malo' })).rejects.toMatchObject({ status: 404, message: 'Mesa no encontrada' })
      })
    })
  })
})
