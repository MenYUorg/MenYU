import type { DiscoveryBusquedaResponse, DiscoveryResponse } from '@menyu/types'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { api } from '../../services/api'
import { reiniciarDiscoveryStore } from '../../store/discoveryStore'
import { useSessionStore } from '../../store/sessionStore'
import { crearOferta, crearRestaurante, crearSesionAbierta } from '../../test/fixtures'
import { DiscoveryPage } from './DiscoveryPage'
import { axe } from '../../test/axe'
import { useAnunciadorStore } from '../../utils/anunciador'

vi.mock('../../services/api', () => ({
  api: {
    discovery: { listar: vi.fn(), buscar: vi.fn() },
    sessions: { open: vi.fn() },
  },
}))

// El escáner real usa la cámara y se prueba aparte: acá importa lo que la pantalla hace con lo que entrega.
vi.mock('../../components/QrScanner', () => ({
  QrScanner: ({ onDetected, onCancel, alternativa }: {
    onDetected: (raw: string) => void
    onCancel: () => void
    alternativa: { texto: string; ayuda?: string; onElegir: () => void }
  }) => (
    <div role="dialog" aria-label="Escáner de prueba">
      <button onClick={() => onDetected('https://menyu.app/check-in?restaurantId=rest-1&tableCode=qr-9')}>Leer QR de prueba</button>
      <button onClick={onCancel}>Cerrar escáner</button>
      <button onClick={alternativa.onElegir}>{alternativa.texto}</button>
      {alternativa.ayuda && <p>{alternativa.ayuda}</p>}
    </div>
  ),
}))

const listar = vi.mocked(api.discovery.listar)
const buscarEnApi = vi.mocked(api.discovery.buscar)
const abrirSesion = vi.mocked(api.sessions.open)

const LISTADO: DiscoveryResponse = {
  restaurantes: [
    crearRestaurante({ id: 'parrilla', nombre: 'La Parrilla del Puerto', cantidadOfertas: 2 }),
    crearRestaurante({ id: 'vito', nombre: 'Pizzería Don Vito', direccion: null, cantidadOfertas: 1 }),
  ],
  ofertas: [
    crearOferta({ id: 'o1', nombre: 'Pizza muzzarella grande', restaurante: { id: 'vito', nombre: 'Pizzería Don Vito' } }),
    crearOferta({ id: 'o2', nombre: 'Milanesa napolitana', restaurante: { id: 'parrilla', nombre: 'La Parrilla del Puerto' } }),
  ],
}

const SIN_RESULTADOS: DiscoveryBusquedaResponse = { ofertas: [], restaurantes: [], restaurantesConPlatos: [] }

function renderPagina() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<DiscoveryPage />} />
        <Route path="/restaurante/:id" element={<p>pantalla del restaurante</p>} />
        <Route path="/menu" element={<p>pantalla del menú</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

/** Deja que corran los timers y las promesas pendientes. */
const esperar = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

const buscador = () => screen.getByRole('textbox', { name: 'Buscar restaurantes o platos' })
const escribir = (texto: string) => fireEvent.change(buscador(), { target: { value: texto } })
const titulosDeSeccion = () => screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)

describe('DiscoveryPage', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    reiniciarDiscoveryStore()
    listar.mockReset().mockResolvedValue(LISTADO)
    buscarEnApi.mockReset().mockResolvedValue(SIN_RESULTADOS)
    abrirSesion.mockReset()
    sessionStorage.clear()
    localStorage.clear()
    useSessionStore.getState().clear()
    useSessionStore.setState({ loading: false, error: null })
    Element.prototype.scrollIntoView = vi.fn()
  })

  afterEach(() => vi.useRealTimers())

  describe('la home', () => {
    it('al abrirse pide el listado y muestra el título y el buscador', async () => {
      renderPagina()
      await esperar()

      expect(listar).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('heading', { level: 1, name: 'Descubrí dónde comer' })).toBeInTheDocument()
      expect(buscador()).toBeInTheDocument()
    })

    it('mientras llega el listado muestra esqueletos y no una pantalla vacía', async () => {
      listar.mockReturnValue(new Promise(() => {}))

      renderPagina()
      await esperar()

      expect(screen.getByLabelText('Cargando restaurantes y ofertas')).toHaveAttribute('aria-busy', 'true')
      expect(screen.queryByText('Todavía no hay restaurantes')).not.toBeInTheDocument()
    })

    it('muestra primero las ofertas y después los restaurantes', async () => {
      renderPagina()
      await esperar()

      expect(titulosDeSeccion().slice(0, 2)).toEqual(['Ofertas', 'Restaurantes'])
      expect(screen.getByText('Pizza muzzarella grande')).toBeInTheDocument()
      expect(screen.getByRole('heading', { level: 3, name: 'La Parrilla del Puerto' })).toBeInTheDocument()
      expect(screen.getByText('Dirección no cargada')).toBeInTheDocument()
    })

    it('sin ofertas la sección desaparece (no queda un bloque vacío)', async () => {
      listar.mockResolvedValue({ ...LISTADO, ofertas: [] })

      renderPagina()
      await esperar()

      expect(screen.queryByRole('heading', { name: 'Ofertas' })).not.toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Restaurantes' })).toBeInTheDocument()
    })

    it('sin restaurantes lo dice', async () => {
      listar.mockResolvedValue({ restaurantes: [], ofertas: [] })

      renderPagina()
      await esperar()

      expect(screen.getByText('Todavía no hay restaurantes')).toBeInTheDocument()
    })

    it('si falla la carga avisa y "Reintentar" vuelve a pedir', async () => {
      listar.mockRejectedValueOnce(new Error('sin conexión'))

      renderPagina()
      await esperar()
      expect(screen.getByRole('alert')).toHaveTextContent('No pudimos cargar los restaurantes')
      expect(buscador()).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
      await esperar()

      expect(listar).toHaveBeenCalledTimes(2)
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(screen.getByRole('heading', { level: 3, name: 'Pizzería Don Vito' })).toBeInTheDocument()
    })

    it('tocar un restaurante abre su pantalla', async () => {
      renderPagina()
      await esperar()

      // (la oferta de la parrilla también nombra al restaurante: se toca la tarjeta del restaurante)
      fireEvent.click(screen.getByRole('heading', { level: 3, name: 'La Parrilla del Puerto' }).closest('a') as HTMLElement)

      expect(screen.getByText('pantalla del restaurante')).toBeInTheDocument()
    })

    it('tocar una oferta abre la pantalla de su restaurante', async () => {
      renderPagina()
      await esperar()

      expect(screen.getByRole('link', { name: /Pizza muzzarella grande/ })).toHaveAttribute('href', '/restaurante/vito')
    })

    it('tiene el header con Ingresar y Registrarme', async () => {
      renderPagina()
      await esperar()

      expect(screen.getByRole('button', { name: 'Ingresar' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Registrarme' })).toBeInTheDocument()
    })
  })

  describe('buscador', () => {
    beforeEach(() => {
      renderPagina()
    })

    it('el campo tiene el tope de largo del servidor (60): más daba "No pudimos buscar. Revisá tu conexión"', () => {
      expect(buscador()).toHaveAttribute('maxlength', '60')
    })

    it('con una sola letra avisa que hacen falta dos y no busca', async () => {
      await esperar()

      escribir('c')
      await esperar(1000)

      expect(screen.getByText('Escribí al menos 2 letras para buscar.')).toBeInTheDocument()
      expect(buscarEnApi).not.toHaveBeenCalled()
      expect(titulosDeSeccion()[0]).toBe('Ofertas')
    })

    it('espera un instante a que termines de escribir y busca una sola vez', async () => {
      await esperar()

      escribir('ca')
      await esperar(200)
      escribir('caf')
      await esperar(200)
      escribir('cafe')
      expect(buscarEnApi).not.toHaveBeenCalled()
      await esperar(300)

      expect(buscarEnApi).toHaveBeenCalledTimes(1)
      expect(buscarEnApi).toHaveBeenCalledWith('cafe')
    })

    it('Enter busca enseguida', async () => {
      await esperar()
      escribir('cafe')

      fireEvent.submit(buscador().closest('form') as HTMLFormElement)
      await esperar()

      expect(buscarEnApi).toHaveBeenCalledWith('cafe')
    })

    it('muestra los tres grupos en orden: ofertas, restaurantes y restaurantes con platos', async () => {
      buscarEnApi.mockResolvedValue({
        ofertas: [crearOferta({ id: 'o9', nombre: 'Café + medialuna' })],
        restaurantes: [crearRestaurante({ id: 'almendra', nombre: 'Café Almendra' })],
        restaurantesConPlatos: [crearRestaurante({ id: 'verde', nombre: 'Verde Vivo' })],
      })
      await esperar()

      escribir('cafe')
      await esperar(300)

      expect(titulosDeSeccion()).toEqual(['Ofertas', 'Restaurantes', 'Con platos que coinciden'])
      expect(screen.getByText(/Resultados para/)).toHaveTextContent('Resultados para “cafe”')
      // los restaurantes con platos son restaurantes comunes: sin decir qué platos coincidieron
      const conPlatos = screen.getByRole('heading', { name: 'Con platos que coinciden' }).closest('section') as HTMLElement
      expect(within(conPlatos).getByRole('heading', { level: 3, name: 'Verde Vivo' })).toBeInTheDocument()
      expect(within(conPlatos).getByRole('link').textContent).not.toMatch(/plato/i)
    })

    it('un grupo sin resultados no se muestra', async () => {
      buscarEnApi.mockResolvedValue({ ofertas: [], restaurantes: [crearRestaurante({ id: 'a', nombre: 'Café Almendra' })], restaurantesConPlatos: [] })
      await esperar()

      escribir('cafe')
      await esperar(300)

      expect(titulosDeSeccion()).toEqual(['Restaurantes'])
    })

    it('mientras llega la respuesta muestra "Buscando…" y atenúa los resultados anteriores en vez de vaciar la pantalla', async () => {
      buscarEnApi.mockResolvedValueOnce({ ofertas: [], restaurantes: [crearRestaurante({ id: 'a', nombre: 'Café Almendra' })], restaurantesConPlatos: [] })
      await esperar()
      escribir('cafe')
      await esperar(300)
      buscarEnApi.mockReturnValueOnce(new Promise(() => {}))

      escribir('cafeteria')
      await esperar(300)

      expect(screen.getByText('Buscando…')).toBeInTheDocument()
      expect(screen.getByTestId('resultados-atenuados')).toHaveTextContent('Café Almendra')
      // atenuados y sin poder tocarse mientras llegan los nuevos
      expect(screen.getByTestId('resultados-atenuados')).toHaveStyle({ opacity: '0.45', pointerEvents: 'none' })
    })

    it('la primera búsqueda muestra solo "Buscando…" hasta que llega', async () => {
      buscarEnApi.mockReturnValue(new Promise(() => {}))
      await esperar()

      escribir('cafe')
      await esperar(300)

      expect(screen.getByText('Buscando…')).toBeInTheDocument()
      expect(screen.queryByText('Todavía no hay restaurantes')).not.toBeInTheDocument()
      expect(screen.queryByText(/No encontramos nada/)).not.toBeInTheDocument()
    })

    it('sin resultados lo dice con la palabra buscada y "Borrar búsqueda" vuelve a la home', async () => {
      await esperar()

      escribir('xyz')
      await esperar(300)
      expect(screen.getByText('No encontramos nada para “xyz”')).toBeInTheDocument()

      // hay dos "Borrar búsqueda": la cruz del buscador y el botón de este bloque (el último)
      const borrar = screen.getAllByRole('button', { name: 'Borrar búsqueda' })
      fireEvent.click(borrar[borrar.length - 1] as HTMLElement)
      await esperar()

      expect(buscador()).toHaveValue('')
      expect(titulosDeSeccion()[0]).toBe('Ofertas')
    })

    it('la cruz del buscador borra el texto y vuelve a la home', async () => {
      await esperar()
      escribir('cafe')
      await esperar(300)

      fireEvent.click(screen.getAllByRole('button', { name: 'Borrar búsqueda' })[0] as HTMLElement)
      await esperar()

      expect(buscador()).toHaveValue('')
      expect(screen.queryByText(/No encontramos nada/)).not.toBeInTheDocument()
      expect(screen.getByRole('heading', { level: 3, name: 'La Parrilla del Puerto' })).toBeInTheDocument()
    })

    it('la cruz solo aparece cuando hay texto', async () => {
      await esperar()
      expect(screen.queryByRole('button', { name: 'Borrar búsqueda' })).not.toBeInTheDocument()

      escribir('c')

      expect(screen.getByRole('button', { name: 'Borrar búsqueda' })).toBeInTheDocument()
    })

    it('si falla la búsqueda avisa y "Reintentar" busca de nuevo', async () => {
      buscarEnApi.mockRejectedValueOnce(new Error('sin conexión'))
      await esperar()

      escribir('cafe')
      await esperar(300)
      expect(screen.getByRole('alert')).toHaveTextContent('No pudimos buscar')

      buscarEnApi.mockResolvedValueOnce({ ofertas: [], restaurantes: [crearRestaurante({ id: 'a', nombre: 'Café Almendra' })], restaurantesConPlatos: [] })
      fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
      await esperar()

      expect(buscarEnApi).toHaveBeenCalledTimes(2)
      expect(screen.getByRole('heading', { level: 3, name: 'Café Almendra' })).toBeInTheDocument()
    })

    it('borrar el texto hasta una letra vuelve a la home sin esperar', async () => {
      buscarEnApi.mockResolvedValue({ ofertas: [], restaurantes: [crearRestaurante({ id: 'a', nombre: 'Café Almendra' })], restaurantesConPlatos: [] })
      await esperar()
      escribir('cafe')
      await esperar(300)

      escribir('c')

      expect(titulosDeSeccion()[0]).toBe('Ofertas')
    })
  })

  describe('"Escanear el QR de mi mesa"', () => {
    beforeEach(() => {
      renderPagina()
    })

    const escanear = () => fireEvent.click(screen.getByRole('button', { name: 'Escanear el QR de mi mesa' }))

    it('está debajo del buscador y abre el escáner', async () => {
      await esperar()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

      escanear()

      expect(screen.getByRole('dialog', { name: 'Escáner de prueba' })).toBeInTheDocument()
    })

    it('"Cancelar" cierra el escáner', async () => {
      await esperar()
      escanear()

      fireEvent.click(screen.getByRole('button', { name: 'Cerrar escáner' }))

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('al leer el QR abre la sesión con el código de la mesa y el restaurante del link, y va al menú', async () => {
      abrirSesion.mockResolvedValue(crearSesionAbierta())
      await esperar()
      escanear()

      fireEvent.click(screen.getByRole('button', { name: 'Leer QR de prueba' }))
      await esperar()

      expect(abrirSesion).toHaveBeenCalledWith({ qrToken: 'qr-9', restauranteId: 'rest-1' })
      expect(screen.getByText('pantalla del menú')).toBeInTheDocument()
    })

    it('si el servidor responde que la mesa es de otro restaurante (409), avisa y no va al menú', async () => {
      abrirSesion.mockRejectedValue(Object.assign(new Error('Ese QR no es de este restaurante'), { status: 409 }))
      await esperar()
      escanear()

      fireEvent.click(screen.getByRole('button', { name: 'Leer QR de prueba' }))
      await esperar()

      expect(screen.getByRole('alert')).toHaveTextContent('No pudimos abrir tu mesa con ese QR')
      expect(screen.queryByText('pantalla del menú')).not.toBeInTheDocument()
    })

    it('mientras abre la mesa lo dice y no se puede volver a tocar', async () => {
      abrirSesion.mockReturnValue(new Promise(() => {}))
      await esperar()
      escanear()

      fireEvent.click(screen.getByRole('button', { name: 'Leer QR de prueba' }))
      await esperar()

      const boton = screen.getByRole('button', { name: 'Abriendo tu mesa…' })
      expect(boton).toBeDisabled()
    })

    it('si el QR no abre una mesa avisa y el aviso se va al volver a escanear', async () => {
      abrirSesion.mockRejectedValue(new Error('Mesa no encontrada'))
      await esperar()
      escanear()
      fireEvent.click(screen.getByRole('button', { name: 'Leer QR de prueba' }))
      await esperar()

      expect(screen.getByRole('alert')).toHaveTextContent('No pudimos abrir tu mesa con ese QR')

      escanear()

      expect(screen.queryByText(/No pudimos abrir tu mesa con ese QR/)).not.toBeInTheDocument()
    })

    it('una mesa en modo seguro muestra primero la pantalla del anfitrión', async () => {
      abrirSesion.mockResolvedValue(crearSesionAbierta({ esAnfitrion: true, modoSesion: 'seguro', codigoSesion: '731' }))
      await esperar()
      escanear()

      fireEvent.click(screen.getByRole('button', { name: 'Leer QR de prueba' }))
      await esperar()

      expect(screen.getByText('¡Sos el anfitrión de la mesa!')).toBeInTheDocument()
      expect(screen.getByText('731')).toBeInTheDocument()
    })

    it('si la cámara falla, la salida es "Elegir mi restaurante": cierra el escáner, vuelve a la lista y sube a ella', async () => {
      await esperar()
      escribir('cafe')
      await esperar(300)
      escanear()
      expect(screen.getByText('Elegí tu restaurante en la lista e ingresá con el PIN de tu mesa.')).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Elegir mi restaurante' }))
      await esperar()

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(buscador()).toHaveValue('')
      expect(Element.prototype.scrollIntoView).toHaveBeenCalled()
      const lista = screen.getByRole('heading', { name: 'Restaurantes' }).closest('section')
      expect(lista).toHaveAttribute('id', 'restaurantes')
    })
  })

  describe('lectores de pantalla (accesibilidad)', () => {
    const anunciado = () => useAnunciadorStore.getState().mensaje
    /** El párrafo "Buscando…": una sola región de estado, siempre montada. */
    const regionDeBusqueda = (contenedor: HTMLElement) => contenedor.querySelector('p[role="status"]') as HTMLElement

    const PIZZA = crearOferta({ id: 'o1', nombre: 'Pizza muzzarella grande', restaurante: { id: 'vito', nombre: 'Pizzería Don Vito' } })
    const OTRA_PIZZA = crearOferta({ id: 'o2', nombre: 'Pizza fugazzeta', restaurante: { id: 'vito', nombre: 'Pizzería Don Vito' } })
    const VITO = crearRestaurante({ id: 'vito', nombre: 'Pizzería Don Vito' })

    beforeEach(() => {
      useAnunciadorStore.setState({ mensaje: '', numero: 0 })
    })

    describe('"Buscando…" es una región de estado siempre montada', () => {
      it('desde el primer momento existe, vacía y fuera de la vista', async () => {
        const { container } = renderPagina()
        await esperar()

        const region = regionDeBusqueda(container)
        expect(region).not.toBeNull()
        expect(region).toHaveClass('sr-only')
        expect(region.textContent).toBe('')
      })

      it('al buscar, esa misma región pasa a decir "Buscando…" y se vacía de nuevo cuando llegan los resultados', async () => {
        let responder!: (respuesta: DiscoveryBusquedaResponse) => void
        buscarEnApi.mockReturnValueOnce(new Promise((resolver) => { responder = resolver }))
        const { container } = renderPagina()
        await esperar()
        const region = regionDeBusqueda(container)

        escribir('pizza')
        await esperar(300)
        expect(regionDeBusqueda(container)).toBe(region)
        expect(region).toHaveTextContent('Buscando…')
        expect(region).not.toHaveClass('sr-only')

        await act(async () => { responder({ ofertas: [PIZZA], restaurantes: [VITO], restaurantesConPlatos: [] }) })

        expect(regionDeBusqueda(container)).toBe(region)
        expect(region.textContent).toBe('')
        expect(region).toHaveClass('sr-only')
      })

      it('"Buscando…" aparece una sola vez (no hay otro párrafo igual en los resultados)', async () => {
        buscarEnApi.mockReturnValue(new Promise(() => {}))
        renderPagina()
        await esperar()

        escribir('pizza')
        await esperar(300)

        expect(screen.getAllByText('Buscando…')).toHaveLength(1)
      })
    })

    describe('anuncia cuántos resultados dio la búsqueda', () => {
      it('"2 ofertas y 1 restaurante" cuando llegan', async () => {
        buscarEnApi.mockResolvedValue({ ofertas: [PIZZA, OTRA_PIZZA], restaurantes: [VITO], restaurantesConPlatos: [] })
        renderPagina()
        await esperar()

        escribir('pizza')
        await esperar(300)

        expect(anunciado()).toBe('2 ofertas y 1 restaurante')
        expect(useAnunciadorStore.getState().numero).toBe(1)
      })

      it('sin resultados lo dice con la palabra buscada', async () => {
        renderPagina()
        await esperar()

        escribir('xyz')
        await esperar(300)

        expect(anunciado()).toBe('No encontramos nada para “xyz”')
      })

      it('no anuncia nada con menos de 2 letras, ni mientras llega la respuesta', async () => {
        buscarEnApi.mockReturnValue(new Promise(() => {}))
        renderPagina()
        await esperar()

        escribir('p')
        await esperar(300)
        expect(anunciado()).toBe('')

        escribir('pi')
        await esperar(300)
        expect(anunciado()).toBe('')
      })

      it('cada búsqueda nueva anuncia lo suyo', async () => {
        buscarEnApi
          .mockResolvedValueOnce({ ofertas: [PIZZA], restaurantes: [], restaurantesConPlatos: [] })
          .mockResolvedValueOnce({ ofertas: [], restaurantes: [VITO], restaurantesConPlatos: [] })
        renderPagina()
        await esperar()

        escribir('pizza')
        await esperar(300)
        expect(anunciado()).toBe('1 oferta')

        escribir('vito')
        await esperar(300)
        expect(anunciado()).toBe('1 restaurante')
        expect(useAnunciadorStore.getState().numero).toBe(2)
      })

      it('si la búsqueda falla, el aviso de error es una alerta (no se anuncian resultados)', async () => {
        buscarEnApi.mockRejectedValue(new Error('sin conexión'))
        renderPagina()
        await esperar()

        escribir('pizza')
        await esperar(300)

        expect(screen.getByRole('alert')).toHaveTextContent('No pudimos buscar')
        expect(anunciado()).toBe('')
      })
    })

    it('las fotos de las ofertas son decorativas: el nombre ya está escrito en la tarjeta', async () => {
      const { container } = renderPagina()
      await esperar()

      expect(screen.queryByRole('img', { name: 'Pizza muzzarella grande' })).not.toBeInTheDocument()
      expect(screen.getByRole('link', { name: /Pizza muzzarella grande/ })).toBeInTheDocument()
      const fotos = Array.from(container.querySelectorAll('a img'))
      expect(fotos.length).toBeGreaterThan(0)
      for (const foto of fotos) expect(foto).toHaveAttribute('alt', '')
    })

    it('no tiene violaciones de accesibilidad (axe), con la home y con resultados de búsqueda', async () => {
      buscarEnApi.mockResolvedValue({ ofertas: [PIZZA], restaurantes: [VITO], restaurantesConPlatos: [] })
      const { container } = renderPagina()
      await esperar()
      vi.useRealTimers()
      expect(await axe(container)).toHaveNoViolations()

      vi.useFakeTimers()
      escribir('pizza')
      await esperar(300)
      vi.useRealTimers()
      expect(await axe(container)).toHaveNoViolations()
    })
  })
})
