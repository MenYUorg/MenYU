import { useEffect } from 'react'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AdminLayout } from './AdminLayout'
import { restaurarPantalla, simularPantalla } from '../../test/pantalla'
import { perfilDeOwner, reiniciarSesionDePrueba, sesionDePrueba } from '../../test/authClient'

let rolActual: 'OWNER' | 'GERENTE' | null = 'OWNER'
let contextoCargado = true
let restauranteElegido = 'rest-1'
let errorDeCargaDelContexto: string | null = null
const reintentarContexto = vi.hoisted(() => vi.fn())

vi.mock('@menyu/auth-client', async () => (await import('../../test/authClient')).moduloSimulado())

// `preferenciaDeLaUrl` queda el real: así se comprueba que el layout le pasa a `loadContext` lo que manda web-auth.
const cargarContexto = vi.hoisted(() => vi.fn())

vi.mock('../../store/contextStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../store/contextStore')>()),
  useContextStore: () => ({
    marcas: [{ id: 'marca-1', nombre: 'Marca Seed' }],
    selectedMarcaId: 'marca-1',
    restaurantes: [{ id: 'rest-1', nombre: 'Restaurante Seed' }],
    selectedRestauranteId: restauranteElegido,
    setRestaurante: vi.fn(),
    loadContext: cargarContexto,
    cargado: contextoCargado,
    errorDeCarga: errorDeCargaDelContexto,
    reintentarContexto,
  }),
  useRolActual: () => rolActual,
}))

const CELULAR = 360
const ESCRITORIO = 1280

function renderLayout(ruta = '/admin/menu') {
  return render(
    <MemoryRouter
      initialEntries={[ruta]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Routes>
        <Route element={<AdminLayout />}>
          <Route path="/admin/menu" element={<div>Contenido del menú</div>} />
          <Route path="/admin/tables" element={<div>Contenido de mesas</div>} />
          <Route path="/admin/marca" element={<div>Contenido de marca</div>} />
          <Route path="/admin/cajas" element={<div>Contenido de cajas</div>} />
          <Route path="/admin/comandas" element={<div>Contenido de comandas</div>} />
          <Route path="/admin/turnos" element={<div>Contenido de turnos de caja</div>} />
          <Route path="/admin/turnos/:id" element={<div>Contenido del detalle de un turno</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

describe('AdminLayout', () => {
  beforeEach(() => {
    localStorage.clear()
    rolActual = 'OWNER'
    contextoCargado = true
    errorDeCargaDelContexto = null
    reintentarContexto.mockReset()
    restauranteElegido = 'rest-1'
    reiniciarSesionDePrueba()
    sesionDePrueba.perfil = perfilDeOwner()
    cargarContexto.mockReset()
    cargarContexto.mockResolvedValue(undefined)
  })

  afterEach(restaurarPantalla)

  // B-58: la pantalla se dibuja recién cuando se sabe qué restaurante es
  it('mientras se carga el contexto muestra "Cargando…" en lugar de la pantalla, con el menú puesto', () => {
    simularPantalla(ESCRITORIO)
    contextoCargado = false

    renderLayout()

    expect(screen.getByRole('status')).toHaveTextContent('Cargando…')
    expect(screen.queryByText('Contenido del menú')).not.toBeInTheDocument()
    expect(screen.getByRole('navigation')).toBeInTheDocument()
    expect(cargarContexto).toHaveBeenCalled()
  })

  // B-123: con la API caída, las pantallas decían "Sin restaurante" y "No hay platos" sin explicar nada
  it('si el contexto no se pudo cargar, avisa con "Reintentar" en lugar de la pantalla', async () => {
    simularPantalla(ESCRITORIO)
    errorDeCargaDelContexto = 'No pudimos cargar tus restaurantes. Revisá tu conexión y probá de nuevo.'

    renderLayout()

    expect(screen.getByRole('alert')).toHaveTextContent('No pudimos cargar tus restaurantes')
    expect(screen.queryByText('Contenido del menú')).not.toBeInTheDocument()
    expect(screen.getByRole('navigation')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }))

    expect(reintentarContexto).toHaveBeenCalledTimes(1)
  })

  it('mientras reintenta no muestra el error viejo: solo "Cargando…"', () => {
    simularPantalla(ESCRITORIO)
    contextoCargado = false
    errorDeCargaDelContexto = 'No pudimos cargar tus restaurantes.'

    renderLayout()

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Cargando…')
  })

  // B-71: lo que cada pantalla tenía cargado del restaurante anterior no puede quedar a la vista del nuevo
  it('al cambiar de restaurante la pantalla se vuelve a montar', () => {
    simularPantalla(ESCRITORIO)
    let montajes = 0
    function Contada() {
      useEffect(() => { montajes += 1 }, [])
      return <div>Contenido contado</div>
    }
    const arbol = () => (
      <MemoryRouter initialEntries={['/admin/menu']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route element={<AdminLayout />}>
            <Route path="/admin/menu" element={<Contada />} />
          </Route>
        </Routes>
      </MemoryRouter>
    )
    const { rerender } = render(arbol())
    rerender(arbol())
    expect(montajes).toBe(1)

    restauranteElegido = 'rest-2'
    rerender(arbol())

    expect(montajes).toBe(2)
  })

  describe('en celular', () => {
    it('muestra el menú cerrado y un botón para abrirlo', () => {
      simularPantalla(CELULAR)

      renderLayout()

      expect(screen.getByTestId('sidebar')).toHaveAttribute('aria-hidden', 'true')
      expect(screen.getByRole('button', { name: 'Abrir menú' })).toHaveAttribute('aria-expanded', 'false')
      expect(screen.queryByRole('button', { name: 'Colapsar menú' })).not.toBeInTheDocument()
      expect(screen.getByText('Contenido del menú')).toBeInTheDocument()
    })

    it('el botón hamburguesa abre el drawer con la navegación', async () => {
      simularPantalla(CELULAR)
      const user = userEvent.setup()
      renderLayout()

      await user.click(screen.getByRole('button', { name: 'Abrir menú' }))

      expect(screen.getByTestId('sidebar')).toHaveAttribute('aria-hidden', 'false')
      expect(screen.getByRole('button', { name: 'Abrir menú' })).toHaveAttribute('aria-expanded', 'true')
      expect(screen.getByRole('link', { name: 'Mesas' })).toBeVisible()
    })

    it('el botón de cerrar cierra el drawer', async () => {
      simularPantalla(CELULAR)
      const user = userEvent.setup()
      renderLayout()
      await user.click(screen.getByRole('button', { name: 'Abrir menú' }))

      await user.click(screen.getByRole('button', { name: 'Cerrar menú' }))

      expect(screen.getByTestId('sidebar')).toHaveAttribute('aria-hidden', 'true')
    })

    it('tocar el overlay cierra el drawer', async () => {
      simularPantalla(CELULAR)
      const user = userEvent.setup()
      renderLayout()
      await user.click(screen.getByRole('button', { name: 'Abrir menú' }))

      await user.click(screen.getByTestId('drawer-overlay'))

      expect(screen.getByTestId('sidebar')).toHaveAttribute('aria-hidden', 'true')
    })

    it('Escape cierra el drawer', async () => {
      simularPantalla(CELULAR)
      const user = userEvent.setup()
      renderLayout()
      await user.click(screen.getByRole('button', { name: 'Abrir menú' }))

      await user.keyboard('{Escape}')

      expect(screen.getByTestId('sidebar')).toHaveAttribute('aria-hidden', 'true')
    })

    it('navegar desde el drawer cambia de pantalla y lo cierra', async () => {
      simularPantalla(CELULAR)
      const user = userEvent.setup()
      renderLayout()
      await user.click(screen.getByRole('button', { name: 'Abrir menú' }))

      await user.click(screen.getByRole('link', { name: 'Mesas' }))

      expect(screen.getByText('Contenido de mesas')).toBeInTheDocument()
      expect(screen.getByTestId('sidebar')).toHaveAttribute('aria-hidden', 'true')
    })

    it('si se agranda la pantalla con el drawer abierto, pasa al layout de escritorio', async () => {
      const pantalla = simularPantalla(CELULAR)
      const user = userEvent.setup()
      renderLayout()
      await user.click(screen.getByRole('button', { name: 'Abrir menú' }))

      act(() => pantalla.cambiarAncho(ESCRITORIO))

      expect(screen.queryByRole('button', { name: 'Abrir menú' })).not.toBeInTheDocument()
      expect(screen.queryByTestId('drawer-overlay')).not.toBeInTheDocument()
      expect(screen.getByTestId('sidebar')).toHaveAttribute('aria-hidden', 'false')
    })
  })

  describe('en escritorio', () => {
    it('muestra el sidebar fijo, sin hamburguesa ni overlay', () => {
      simularPantalla(ESCRITORIO)

      renderLayout()

      expect(screen.getByTestId('sidebar')).toHaveStyle({ width: '220px' })
      expect(screen.getByRole('link', { name: 'Mesas' })).toBeVisible()
      expect(screen.queryByRole('button', { name: 'Abrir menú' })).not.toBeInTheDocument()
      expect(screen.queryByTestId('drawer-overlay')).not.toBeInTheDocument()
    })

    it('colapsar el sidebar reduce el ancho y recuerda la elección', async () => {
      simularPantalla(ESCRITORIO)
      const user = userEvent.setup()
      renderLayout()

      await user.click(screen.getByRole('button', { name: 'Colapsar menú' }))

      expect(screen.getByTestId('sidebar')).toHaveStyle({ width: '56px' })
      expect(localStorage.getItem('menyu-sidebar-open')).toBe('false')
    })

    it('respeta el sidebar colapsado que quedó guardado', () => {
      localStorage.setItem('menyu-sidebar-open', 'false')
      simularPantalla(ESCRITORIO)

      renderLayout()

      expect(screen.getByTestId('sidebar')).toHaveStyle({ width: '56px' })
    })

    it('el estado colapsado guardado no afecta al drawer en celular', async () => {
      localStorage.setItem('menyu-sidebar-open', 'false')
      simularPantalla(CELULAR)
      const user = userEvent.setup()
      renderLayout()

      await user.click(screen.getByRole('button', { name: 'Abrir menú' }))

      expect(screen.getByRole('link', { name: 'Mesas' })).toBeVisible()
    })
  })

  describe('Marca y sucursales (logo y dirección)', () => {
    it('el OWNER ve el acceso en el menú y lo puede abrir', async () => {
      simularPantalla(ESCRITORIO)
      const user = userEvent.setup()
      renderLayout()

      const enlace = screen.getByRole('link', { name: 'Marca y sucursales' })
      expect(enlace).toHaveAttribute('href', '/admin/marca')

      await user.click(enlace)

      expect(screen.getByText('Contenido de marca')).toBeInTheDocument()
    })

    it('el título de la pantalla es "Marca y sucursales"', () => {
      simularPantalla(ESCRITORIO)

      renderLayout('/admin/marca')

      expect(screen.getByRole('heading', { name: 'Marca y sucursales' })).toBeInTheDocument()
    })

    it('también se llega desde el menú del celular', async () => {
      simularPantalla(CELULAR)
      const user = userEvent.setup()
      renderLayout()
      await user.click(screen.getByRole('button', { name: 'Abrir menú' }))

      await user.click(screen.getByRole('link', { name: 'Marca y sucursales' }))

      expect(screen.getByText('Contenido de marca')).toBeInTheDocument()
    })

    // Una cuenta ROOT no llega acá: no tiene rol en ningún restaurante y /admin/* la devuelve a su consola.
    it.each(['GERENTE', null] as const)('el rol %s no ve el acceso', (rol) => {
      rolActual = rol
      simularPantalla(ESCRITORIO)

      renderLayout()

      expect(screen.queryByRole('link', { name: 'Marca y sucursales' })).not.toBeInTheDocument()
    })
  })
  describe('Mercado Pago', () => {
    it.each(['OWNER', 'GERENTE'] as const)('el %s ve el acceso, en Configuración, y la ruta lleva a la pantalla', async (rol) => {
      rolActual = rol
      simularPantalla(ESCRITORIO)
      renderLayout()

      expect(screen.getByRole('link', { name: 'Mercado Pago' })).toHaveAttribute('href', '/admin/mercado-pago')
    })
  })
  describe('Cajas (#360)', () => {
    it.each(['OWNER', 'GERENTE'] as const)('el %s ve el acceso y lo puede abrir, con el título "Cajas"', async (rol) => {
      rolActual = rol
      simularPantalla(ESCRITORIO)
      const user = userEvent.setup()
      renderLayout()

      const enlace = screen.getByRole('link', { name: 'Cajas' })
      expect(enlace).toHaveAttribute('href', '/admin/cajas')

      await user.click(enlace)

      expect(screen.getByText('Contenido de cajas')).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Cajas' })).toBeInTheDocument()
    })
  })

  describe('Comandas (#344)', () => {
    it.each(['OWNER', 'GERENTE'] as const)('el %s ve el acceso en CATÁLOGO, debajo de Menú, y lo puede abrir, con el título "Comandas"', async (rol) => {
      rolActual = rol
      simularPantalla(ESCRITORIO)
      const user = userEvent.setup()
      renderLayout()

      const enlace = screen.getByRole('link', { name: 'Comandas' })
      expect(enlace).toHaveAttribute('href', '/admin/comandas')
      const enlaces = screen.getAllByRole('link').map((l) => l.textContent)
      expect(enlaces.indexOf('Comandas')).toBe(enlaces.indexOf('Menú') + 1)

      await user.click(enlace)

      expect(screen.getByText('Contenido de comandas')).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Comandas' })).toBeInTheDocument()
    })
  })

  describe('Turnos de caja (#360)', () => {
    it.each(['OWNER', 'GERENTE'] as const)('el %s ve el acceso justo después de "Caja" y lo puede abrir, con el título "Turnos de caja"', async (rol) => {
      rolActual = rol
      simularPantalla(ESCRITORIO)
      const user = userEvent.setup()
      renderLayout()

      const nombres = screen.getAllByRole('link').map((enlace) => enlace.textContent)
      expect(nombres[nombres.indexOf('Caja') + 1]).toBe('Turnos de caja')
      const enlace = screen.getByRole('link', { name: 'Turnos de caja' })
      expect(enlace).toHaveAttribute('href', '/admin/turnos')

      await user.click(enlace)

      expect(screen.getByText('Contenido de turnos de caja')).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Turnos de caja' })).toBeInTheDocument()
      expect(enlace).toHaveAttribute('aria-current', 'page')
      expect(screen.getByRole('link', { name: 'Caja' })).not.toHaveAttribute('aria-current')
    })

    it.each(['OWNER', 'GERENTE'] as const)('en el detalle de un turno, el %s ve el título "Turnos de caja" y esa entrada activa', (rol) => {
      rolActual = rol
      simularPantalla(ESCRITORIO)

      renderLayout('/admin/turnos/t-1')

      expect(screen.getByText('Contenido del detalle de un turno')).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Turnos de caja' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Turnos de caja' })).toHaveAttribute('aria-current', 'page')
      expect(screen.getByRole('link', { name: 'Caja' })).not.toHaveAttribute('aria-current')
    })
  })

  describe('la carga del contexto', () => {
    it('le pasa el perfil y la preferencia que web-auth dejó en la URL', () => {
      simularPantalla(ESCRITORIO)

      renderLayout('/admin/menu?marcaId=marca-7&restauranteId=rest-9')

      expect(cargarContexto).toHaveBeenCalledWith(
        expect.objectContaining({ email: 'owner@menyu.com' }),
        { marcaId: 'marca-7', restauranteId: 'rest-9' },
      )
    })

    it('sin preferencia en la URL, la carga va sin ids', () => {
      simularPantalla(ESCRITORIO)

      renderLayout('/admin/menu')

      expect(cargarContexto).toHaveBeenCalledWith(expect.anything(), { marcaId: null, restauranteId: null })
    })
  })
})
