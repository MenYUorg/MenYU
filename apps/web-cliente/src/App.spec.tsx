import type { DiscoveryRestauranteDetalle } from '@menyu/types'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from './App'
import { api, ApiError } from './services/api'
import { reiniciarDiscoveryStore } from './store/discoveryStore'
import { useSessionStore } from './store/sessionStore'
import { crearMenu, crearPlato, crearRestaurante } from './test/fixtures'
import { usePublicMenuStore } from './store/publicMenuStore'
import { useComensalStore } from './store/comensalStore'
import { axe } from './test/axe'
import { anunciar, useAnunciadorStore } from './utils/anunciador'

vi.mock('./services/api', async (importarOriginal) => ({
  ...(await importarOriginal<typeof import('./services/api')>()),
  api: {
    discovery: { listar: vi.fn(), buscar: vi.fn(), restaurante: vi.fn() },
    menu: { publico: vi.fn() },
    sessions: { open: vi.fn(), estado: vi.fn() },
  },
}))

// `vi.mock` se eleva arriba de todo, así que el socket falso se define con `vi.hoisted` para existir antes.
const { ioFalso, socketFalso } = vi.hoisted(() => {
  const socketFalso = { on: vi.fn(), off: vi.fn(), emit: vi.fn(), disconnect: vi.fn() }
  return { socketFalso, ioFalso: vi.fn(() => socketFalso) }
})

vi.mock('socket.io-client', () => ({ io: ioFalso }))

// La carta usa el IntersectionObserver para saber qué sección se ve; jsdom no lo trae.
class IntersectionObserverFalso {
  observe = vi.fn()
  unobserve = vi.fn()
  disconnect = vi.fn()
  takeRecords = vi.fn(() => [])
}
beforeAll(() => { vi.stubGlobal('IntersectionObserver', IntersectionObserverFalso) })
afterAll(() => { vi.unstubAllGlobals() })

const PARRILLA: DiscoveryRestauranteDetalle = {
  restaurante: crearRestaurante({ id: 'parrilla', nombre: 'La Parrilla del Puerto' }),
  ofertas: [],
}

/** Abre la app como si se hubiera escrito esa dirección en el navegador. */
function abrirEn(ruta: string) {
  window.history.pushState({}, '', ruta)
  return render(<App />)
}

describe('rutas de la app', () => {
  beforeEach(() => {
    reiniciarDiscoveryStore()
    usePublicMenuStore.setState({ menu: null, loading: false, error: null, errorStatus: null, cargandoDe: null })
    sessionStorage.clear()
    useSessionStore.getState().clear()
    vi.mocked(api.discovery.listar).mockReset().mockResolvedValue({ restaurantes: [], ofertas: [] })
    vi.mocked(api.discovery.restaurante).mockReset().mockResolvedValue(PARRILLA)
  })

  afterEach(() => window.history.pushState({}, '', '/'))

  it('el inicio es el home de Discovery', async () => {
    abrirEn('/')

    expect(await screen.findByRole('heading', { level: 1, name: 'Descubrí dónde comer' })).toBeInTheDocument()
  })

  it('/restaurante/:id abre la pantalla de ese restaurante', async () => {
    abrirEn('/restaurante/parrilla')

    expect(await screen.findByRole('heading', { level: 1, name: 'La Parrilla del Puerto' })).toBeInTheDocument()
    expect(api.discovery.restaurante).toHaveBeenCalledWith('parrilla')
  })

  it('/restaurante/:id/mesa abre el ingreso a una mesa de ese restaurante', async () => {
    abrirEn('/restaurante/parrilla/mesa')

    expect(await screen.findByRole('heading', { level: 1, name: 'Ingresar a una mesa' })).toBeInTheDocument()
    expect(await screen.findByText('La Parrilla del Puerto')).toBeInTheDocument()
  })

  describe('/restaurante/:id/carta (la carta en modo vista)', () => {
    it('es pública: sin sesión de mesa se ve la carta y no redirige al inicio', async () => {
      vi.mocked(api.menu.publico).mockResolvedValue(crearMenu({
        restaurante: { id: 'parrilla', nombre: 'La Parrilla del Puerto', nombreSeccionRecomendados: 'RECOMENDACIONES' },
        categorias: [{ id: 'c1', nombre: 'Principales', orden: 1, itemsDirectos: [crearPlato({ nombre: 'Milanesa napolitana' })] }],
      }))

      abrirEn('/restaurante/parrilla/carta')

      expect(await screen.findByText('Milanesa napolitana')).toBeInTheDocument()
      expect(window.location.pathname).toBe('/restaurante/parrilla/carta')
      expect(api.menu.publico).toHaveBeenCalledWith('parrilla')
      expect(screen.queryByRole('heading', { level: 1, name: 'Descubrí dónde comer' })).not.toBeInTheDocument()
    })

    it('el menú de la mesa (/menu) sí pide sesión: sin ella vuelve al inicio', async () => {
      abrirEn('/menu')

      expect(await screen.findByRole('heading', { level: 1, name: 'Descubrí dónde comer' })).toBeInTheDocument()
      expect(window.location.pathname).toBe('/')
    })
  })

  describe('/ingresar-pin (el PIN ahora se pide dentro de un restaurante)', () => {
    it('lleva al inicio, donde se elige el restaurante', async () => {
      abrirEn('/ingresar-pin')

      expect(await screen.findByRole('heading', { level: 1, name: 'Descubrí dónde comer' })).toBeInTheDocument()
      expect(window.location.pathname).toBe('/')
      expect(screen.queryByLabelText('PIN de mesa')).not.toBeInTheDocument()
    })

    it('reemplaza la entrada del historial: "atrás" no vuelve a una dirección que redirige', async () => {
      const entradasAntes = window.history.length
      window.history.pushState({}, '', '/ingresar-pin')
      const conLaDireccion = window.history.length
      render(<App />)

      await screen.findByRole('heading', { level: 1, name: 'Descubrí dónde comer' })

      expect(window.history.length).toBe(conLaDireccion)
      expect(conLaDireccion).toBe(entradasAntes + 1)
    })
  })
})

describe('SessionGuard: el socket de la mesa', () => {
  beforeEach(() => {
    reiniciarDiscoveryStore()
    sessionStorage.clear()
    useSessionStore.getState().clear()
    ioFalso.mockClear()
    socketFalso.on.mockClear()
    socketFalso.off.mockClear()
    socketFalso.emit.mockClear()
    socketFalso.disconnect.mockClear()
    vi.mocked(api.discovery.listar).mockReset().mockResolvedValue({ restaurantes: [], ofertas: [] })
  })

  /** Las opciones con las que se abrió la conexión número `n` (desde 0). */
  function opcionesDeLaConexion(n: number) {
    return (ioFalso.mock.calls[n] as unknown as [string, { auth: unknown }])[1]
  }

  it('con JWT de mesa lo manda en el handshake', async () => {
    useSessionStore.setState({ restauranteId: 'rest-1', jwt: 'jwt-de-mesa' })

    abrirEn('/')
    await screen.findByRole('heading', { level: 1, name: 'Descubrí dónde comer' })

    expect(ioFalso).toHaveBeenCalledTimes(1)
    expect(opcionesDeLaConexion(0)).toEqual({ transports: ['websocket'], auth: { token: 'jwt-de-mesa' } })
  })

  it('sin JWT conecta igual, sin token', async () => {
    useSessionStore.setState({ restauranteId: 'rest-1', jwt: null })

    abrirEn('/')
    await screen.findByRole('heading', { level: 1, name: 'Descubrí dónde comer' })

    expect(ioFalso).toHaveBeenCalledTimes(1)
    expect(opcionesDeLaConexion(0)).toEqual({ transports: ['websocket'], auth: {} })
  })

  it('con un JWT nuevo en el mismo restaurante reconecta con ese JWT', async () => {
    useSessionStore.setState({ restauranteId: 'rest-1', jwt: 'jwt-viejo' })
    abrirEn('/')
    await screen.findByRole('heading', { level: 1, name: 'Descubrí dónde comer' })

    // Otra mesa del mismo restaurante: `openSession` deja otro JWT sin que cambie `restauranteId`.
    act(() => { useSessionStore.setState({ jwt: 'jwt-nuevo' }) })

    expect(socketFalso.disconnect).toHaveBeenCalledTimes(1)
    expect(ioFalso).toHaveBeenCalledTimes(2)
    expect(opcionesDeLaConexion(1)).toEqual({ transports: ['websocket'], auth: { token: 'jwt-nuevo' } })
  })
})

describe('título, foco y anuncios al navegar (accesibilidad)', () => {
  beforeEach(() => {
    reiniciarDiscoveryStore()
    usePublicMenuStore.setState({ menu: null, loading: false, error: null, errorStatus: null, cargandoDe: null })
    sessionStorage.clear()
    useSessionStore.getState().clear()
    vi.mocked(api.discovery.listar).mockReset().mockResolvedValue({ restaurantes: [], ofertas: [] })
    vi.mocked(api.discovery.restaurante).mockReset().mockResolvedValue(PARRILLA)
    document.title = ''
  })

  afterEach(() => window.history.pushState({}, '', '/'))

  it('el título de la pestaña dice la pantalla y, cuando se sabe, el restaurante', async () => {
    abrirEn('/restaurante/parrilla')
    await screen.findByRole('heading', { level: 1, name: 'La Parrilla del Puerto' })

    expect(document.title).toBe('Restaurante · La Parrilla del Puerto')
  })

  it('en el inicio, sin restaurante, termina en "MenYU"', async () => {
    abrirEn('/')
    await screen.findByRole('heading', { level: 1, name: 'Descubrí dónde comer' })

    expect(document.title).toBe('Descubrir restaurantes · MenYU')
  })

  it('en la primera carga el foco no se mueve', async () => {
    abrirEn('/restaurante/parrilla')
    await screen.findByRole('heading', { level: 1, name: 'La Parrilla del Puerto' })

    expect(document.activeElement).toBe(document.body)
  })

  it('al pasar a otra pantalla el foco va a su <h1>, que se anuncia', async () => {
    abrirEn('/restaurante/parrilla')
    fireEvent.click(await screen.findByRole('link', { name: 'Ingresar a una mesa' }))

    const titulo = await screen.findByRole('heading', { level: 1, name: 'Ingresar a una mesa' })
    await waitFor(() => expect(document.activeElement).toBe(titulo))
    expect(document.title).toBe('Ingresar a una mesa · La Parrilla del Puerto')
  })

  it('cualquier pantalla puede anunciar algo: la región viva ya está montada', async () => {
    abrirEn('/')
    await screen.findByRole('heading', { level: 1, name: 'Descubrí dónde comer' })

    act(() => anunciar('Hamburguesa doble agregada al carrito'))

    expect(screen.getByText('Hamburguesa doble agregada al carrito')).toBeInTheDocument()
  })

  it('el inicio, con todo lo que hay en el <body> (también el anunciador), no tiene violaciones de accesibilidad (axe)', async () => {
    abrirEn('/')
    await screen.findByRole('heading', { level: 1, name: 'Descubrí dónde comer' })

    expect(await axe(document.body)).toHaveNoViolations()
  })
})

describe('el local cierra o cobra la sesión de la mesa (accesibilidad)', () => {
  beforeEach(() => {
    reiniciarDiscoveryStore()
    sessionStorage.clear()
    useSessionStore.getState().clear()
    ioFalso.mockClear()
    socketFalso.on.mockClear()
    vi.mocked(api.discovery.listar).mockReset().mockResolvedValue({ restaurantes: [], ofertas: [] })
    useSessionStore.setState({ restauranteId: 'rest-1', jwt: 'jwt-de-mesa', sesionId: 'ses-1' })
  })

  afterEach(() => window.history.pushState({}, '', '/'))

  /** El manejador de un evento de sesión que la app le puso al socket de la mesa. */
  const alLlegar = (evento: 'sesion:cerrada' | 'sesion:cobrada') => {
    const registro = socketFalso.on.mock.calls.find(([nombre]) => nombre === evento)
    return registro![1] as (datos: { sesionId: string }) => void
  }
  const abrirLaApp = async () => {
    abrirEn('/')
    await screen.findByRole('heading', { level: 1, name: 'Descubrí dónde comer' })
  }
  const pantallaDeAbajo = () => screen.getByRole('heading', { level: 1, name: 'Descubrí dónde comer' })

  // B-28: si la mesa se cerró con el celular desconectado, el aviso no llega: se pregunta cada vez que conecta
  describe('cuando el aviso no pudo llegar', () => {
    const conectar = () => act(async () => { (socketFalso.on.mock.calls.find(([n]) => n === 'connect')![1] as () => void)() })
    beforeEach(() => { vi.mocked(api.sessions.estado).mockReset() })

    it('al conectar, si la sesión ya no está abierta aparece la tarjeta de gracias', async () => {
      vi.mocked(api.sessions.estado).mockResolvedValue({ activa: false })
      await abrirLaApp()

      await conectar()

      expect(api.sessions.estado).toHaveBeenCalledWith('jwt-de-mesa', 'ses-1')
      expect(screen.getByRole('alertdialog', { name: '¡Gracias por su visita!' })).toHaveAccessibleDescription('Su sesión ha sido cerrada. Esperamos verle pronto.')
    })

    it('con el token vencido (401) también', async () => {
      vi.mocked(api.sessions.estado).mockRejectedValue(new ApiError('Session JWT inválido o expirado', 401))
      await abrirLaApp()

      await conectar()

      expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    })

    it.each([
      ['la sesión sigue abierta', () => Promise.resolve({ activa: true })],
      ['no hay conexión', () => Promise.reject(new TypeError('Failed to fetch'))],
      ['el servidor falla', () => Promise.reject(new ApiError('Error 500', 500))],
      ['el servidor todavía no tiene esa ruta', () => Promise.reject(new ApiError('Cannot GET', 404))],
    ])('si %s no aparece nada', async (_caso, respuesta) => {
      vi.mocked(api.sessions.estado).mockImplementation(respuesta)
      await abrirLaApp()

      await conectar()

      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })

    it('sin sesión de mesa no pregunta', async () => {
      useSessionStore.setState({ jwt: null, sesionId: null })
      await abrirLaApp()

      await conectar()

      expect(api.sessions.estado).not.toHaveBeenCalled()
    })

    it('la pantalla del pago acreditado ya despide: no se le superpone la tarjeta', async () => {
      vi.mocked(api.sessions.estado).mockResolvedValue({ activa: false })
      useComensalStore.setState({ comensalId: 'com-1' })
      abrirEn('/pago/exitoso')
      await screen.findByRole('heading', { level: 1, name: '¡Gracias por su visita!' })

      await conectar()

      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })
  })

  it.each(['sesion:cerrada', 'sesion:cobrada'] as const)(
    'con "%s" aparece un diálogo de alerta con el foco en su mensaje, y la pantalla de abajo queda inerte',
    async (evento) => {
      await abrirLaApp()
      expect(pantallaDeAbajo().closest('[inert]')).toBeNull()

      act(() => alLlegar(evento)({ sesionId: 'ses-1' }))

      const dialogo = screen.getByRole('alertdialog', { name: '¡Gracias por su visita!' })
      expect(dialogo).toHaveAccessibleDescription('Su sesión ha sido cerrada. Esperamos verle pronto.')
      expect(screen.getByRole('heading', { level: 2, name: '¡Gracias por su visita!' })).toHaveFocus()
      expect(pantallaDeAbajo().closest('[inert]')).not.toBeNull()
    },
  )

  it('con el chat del asistente abierto, la tarjeta de gracias lo cierra: no quedan dos diálogos ni el foco atrapado en el chat', async () => {
    usePublicMenuStore.setState({ menu: null, loading: false, error: null, errorStatus: null, cargandoDe: null })
    vi.mocked(api.menu.publico).mockResolvedValue(crearMenu({
      restaurante: { id: 'rest-1', nombre: 'La Parrilla', asistenteHabilitado: true },
      categorias: [{ id: 'c1', nombre: 'Principales', orden: 1, itemsDirectos: [crearPlato({ nombre: 'Milanesa napolitana' })] }],
    }))
    abrirEn('/restaurante/rest-1/carta')
    await userEvent.click(await screen.findByRole('button', { name: 'Asistente' }))
    await screen.findByRole('textbox', { name: 'Tu pregunta' }, { timeout: 5000 })

    act(() => alLlegar('sesion:cobrada')({ sesionId: 'ses-1' }))

    expect(screen.getByRole('alertdialog', { name: '¡Gracias por su visita!' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Asistente' })).not.toBeInTheDocument()
  })

  it('un aviso de otra sesión no abre nada', async () => {
    await abrirLaApp()

    act(() => alLlegar('sesion:cerrada')({ sesionId: 'otra-sesion' }))

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(pantallaDeAbajo().closest('[inert]')).toBeNull()
  })

  it('"Salir" cierra el diálogo, borra la sesión y vuelve a quedar toda la pantalla activa', async () => {
    await abrirLaApp()
    act(() => alLlegar('sesion:cerrada')({ sesionId: 'ses-1' }))

    fireEvent.click(screen.getByRole('button', { name: 'Salir' }))

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(useSessionStore.getState().sesionId).toBeNull()
    expect(pantallaDeAbajo().closest('[inert]')).toBeNull()
  })

  it('con el diálogo abierto no tiene violaciones de accesibilidad (axe)', async () => {
    await abrirLaApp()
    act(() => alLlegar('sesion:cerrada')({ sesionId: 'ses-1' }))

    expect(await axe(document.body)).toHaveNoViolations()
  })
})

describe('el restaurante cambia el menú con la mesa abierta (accesibilidad)', () => {
  beforeEach(() => {
    reiniciarDiscoveryStore()
    usePublicMenuStore.setState({ menu: null, loading: false, error: null, errorStatus: null, cargandoDe: null })
    sessionStorage.clear()
    useSessionStore.getState().clear()
    useAnunciadorStore.setState({ mensaje: '', numero: 0 })
    ioFalso.mockClear()
    socketFalso.on.mockClear()
    vi.mocked(api.discovery.listar).mockReset().mockResolvedValue({ restaurantes: [], ofertas: [] })
    vi.mocked(api.menu.publico).mockReset()
    useSessionStore.setState({ restauranteId: 'rest-1', jwt: 'jwt-de-mesa' })
  })

  afterEach(() => window.history.pushState({}, '', '/'))

  /** El manejador del evento `menu:updated` que la app le puso al socket de la mesa. */
  const alActualizarElMenu = () => {
    const registro = socketFalso.on.mock.calls.find(([evento]) => evento === 'menu:updated')
    return registro![1] as (datos: { restauranteId: string }) => void
  }

  it('se vuelve a pedir el menú y, cuando llegó, se anuncia "El menú se actualizó"', async () => {
    vi.mocked(api.menu.publico).mockResolvedValue(crearMenu())
    abrirEn('/')
    await screen.findByRole('heading', { level: 1, name: 'Descubrí dónde comer' })

    await act(async () => { alActualizarElMenu()({ restauranteId: 'rest-1' }) })

    expect(api.menu.publico).toHaveBeenCalledWith('rest-1')
    expect(useAnunciadorStore.getState().mensaje).toBe('El menú se actualizó')
    expect(useAnunciadorStore.getState().numero).toBe(1)
  })

  it('si el aviso es de otro restaurante, no hace nada ni anuncia', async () => {
    abrirEn('/')
    await screen.findByRole('heading', { level: 1, name: 'Descubrí dónde comer' })

    await act(async () => { alActualizarElMenu()({ restauranteId: 'otro-restaurante' }) })

    expect(api.menu.publico).not.toHaveBeenCalled()
    expect(useAnunciadorStore.getState().mensaje).toBe('')
  })

  // B-35: la carta que se está mirando se reemplaza al llegar la nueva; no se borra mientras tanto ni si falla
  it('mientras llega la nueva sigue la que estaba, sin pantalla de carga', async () => {
    const vieja = crearMenu({ restaurante: { id: 'rest-1', nombre: 'Antes', nombreSeccionRecomendados: 'RECOMENDACIONES' } })
    const nueva = crearMenu({ restaurante: { id: 'rest-1', nombre: 'Después', nombreSeccionRecomendados: 'RECOMENDACIONES' } })
    usePublicMenuStore.setState({ menu: vieja })
    let llegar!: () => void
    vi.mocked(api.menu.publico).mockReturnValue(new Promise((resolver) => { llegar = () => resolver(nueva) }))
    abrirEn('/')
    await screen.findByRole('heading', { level: 1, name: 'Descubrí dónde comer' })

    act(() => alActualizarElMenu()({ restauranteId: 'rest-1' }))

    expect(usePublicMenuStore.getState()).toMatchObject({ menu: vieja, loading: false })
    await act(async () => { llegar() })
    expect(usePublicMenuStore.getState().menu).toBe(nueva)
    expect(useAnunciadorStore.getState().mensaje).toBe('El menú se actualizó')
  })

  it('si la nueva no llega queda la que estaba, sin error', async () => {
    const vieja = crearMenu({ restaurante: { id: 'rest-1', nombre: 'Antes', nombreSeccionRecomendados: 'RECOMENDACIONES' } })
    usePublicMenuStore.setState({ menu: vieja })
    vi.mocked(api.menu.publico).mockRejectedValue(new Error('sin conexión'))
    abrirEn('/')
    await screen.findByRole('heading', { level: 1, name: 'Descubrí dónde comer' })

    await act(async () => { alActualizarElMenu()({ restauranteId: 'rest-1' }) })

    expect(usePublicMenuStore.getState()).toMatchObject({ menu: vieja, error: null })
    expect(useAnunciadorStore.getState().mensaje).toBe('')
  })

  it('si el menú nuevo no se pudo traer, no dice que se actualizó', async () => {
    vi.mocked(api.menu.publico).mockRejectedValue(new Error('sin conexión'))
    abrirEn('/')
    await screen.findByRole('heading', { level: 1, name: 'Descubrí dónde comer' })

    await act(async () => { alActualizarElMenu()({ restauranteId: 'rest-1' }) })

    expect(api.menu.publico).toHaveBeenCalledWith('rest-1')
    expect(useAnunciadorStore.getState().mensaje).toBe('')
  })
})
