import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import type { Mesa } from '@menyu/types'
import { io } from 'socket.io-client'
import { api, ApiError, type SesionActivaRico, type WaiterCallRico } from '../../services/api'
import { useCajasStore } from '../../store/cajasStore'
import { perfilDeJefeSalon, perfilDePrueba, membresiaDeRestaurante, reiniciarSesionDePrueba } from '../../test/authClient'
import { montarContexto, reiniciarContexto } from '../../test/contexto'
import { MesasPage } from './MesasPage'

const ANA = perfilDePrueba({ nombre: 'Ana Pérez', membresias: [membresiaDeRestaurante('MOZO', 'rest-1')] })

vi.mock('@menyu/auth-client', async () => (await import('../../test/authClient')).moduloSimulado())
vi.mock('@menyu/ui', () => ({ LogoMenYuOscuro: () => <span>MenYU</span> }))
// `ApiError` real: los casos de error de red, 500 y 503 (SCRUM-16) distinguen por su `status`. El restaurante sale del
// contexto desde la 4.6, así que ya no hay `mozoStore` que simular, ni `getToken`: el token lo pone el cliente de la API.
vi.mock('../../services/api', async (importOriginal) => ({
  ApiError: (await importOriginal<typeof import('../../services/api')>()).ApiError,
  api: {
    mesas: { getAll: vi.fn() },
    sesiones: { getActiva: vi.fn(), cerrar: vi.fn() },
    waiterCalls: { getAll: vi.fn() },
    cajas: { abiertas: vi.fn() },
  },
}))

/** Socket falso: guarda los handlers para poder "recibir" eventos del servidor. */
const socket = {
  handlers: new Map<string, (dato?: unknown) => void>(),
  // La pantalla y el que vigila la conexión escuchan el mismo evento: se llaman los dos
  on: vi.fn((evento: string, fn: (dato?: unknown) => void) => {
    const anterior = socket.handlers.get(evento)
    socket.handlers.set(evento, anterior ? (dato?: unknown) => { anterior(dato); fn(dato) } : fn)
  }),
  off: vi.fn(),
  emit: vi.fn(),
  disconnect: vi.fn(),
}
vi.mock('socket.io-client', () => ({ io: vi.fn(() => socket) }))

const mesasApi = vi.mocked(api.mesas)
const sesionesApi = vi.mocked(api.sesiones)
const llamadosApi = vi.mocked(api.waiterCalls)
const cajasApi = vi.mocked(api.cajas.abiertas)

const mesa = (id: string, numero: string, estado = 'libre') => ({ id, numero, estado, restauranteId: 'rest-1' }) as unknown as Mesa

const sesion = (sesionId: string, extra: Partial<SesionActivaRico> = {}): SesionActivaRico => ({
  sesionId,
  creadaEn: new Date(Date.now() - 75 * 60000).toISOString(),
  cantidadClientes: 3,
  totalAcumulado: 12500,
  llamadoActivo: null,
  pedidos: [
    {
      id: 'abcdef12',
      estado: 'listo',
      createdAt: new Date().toISOString(),
      items: [{ id: 'i1', cantidad: 2, precioUnitario: 1000, itemNombre: 'Milanesa', modificaciones: [{ ingredienteNombre: 'Cebolla', tipo: 'quitar' }, { ingredienteNombre: 'Queso', tipo: 'AGREGAR' }] }],
    },
    { id: 'zzzzzz99', estado: 'raro', createdAt: new Date().toISOString(), items: [] },
  ],
  ...extra,
})

const llamado = (mesaNumero: string): WaiterCallRico => ({
  id: `ll-${mesaNumero}`, sesionId: 's', mozoId: null, estado: 'pendiente', motivo: 'general', createdAt: new Date().toISOString(), sesion: { mesa: { numero: mesaNumero } },
})

const LIBRE = mesa('m1', '1')
const OCUPADA = mesa('m2', '2', 'ocupada')

function Destino() {
  const { pathname, search } = useLocation()
  return <p>destino {pathname}{search}</p>
}

function abrir(ruta = '/mozo/mesas') {
  return render(
    <MemoryRouter initialEntries={[ruta]}>
      <Routes>
        <Route path="/mozo/mesas" element={<MesasPage />} />
        <Route path="*" element={<Destino />} />
      </Routes>
    </MemoryRouter>,
  )
}

async function abrirConMesas(mesas: Mesa[] = [LIBRE, OCUPADA], ruta?: string) {
  mesasApi.getAll.mockResolvedValue(mesas)
  abrir(ruta)
  await screen.findByText(mesas[0].numero, { selector: 'span' })
}

const tile = (numero: string) => screen.getByText(numero, { selector: 'span' }).closest('div[style*="cursor: pointer"]') as HTMLElement
const recibir = (evento: string, dato?: unknown) => act(() => { socket.handlers.get(evento)!(dato) })

beforeEach(() => {
  reiniciarSesionDePrueba()
  reiniciarContexto()
  montarContexto(ANA)
  vi.clearAllMocks()
  useCajasStore.setState({ restauranteId: null, cajas: null })
  cajasApi.mockResolvedValue({ cajas: [] })
  socket.handlers.clear()
  llamadosApi.getAll.mockResolvedValue([])
  sesionesApi.getActiva.mockResolvedValue(sesion('ses-2'))
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('MesasPage (mozo)', () => {
  // B-26 y B-27 de docs/calidad/revision-bugs: una mesa cobrada seguía "Ocupada", una abierta por un comensal no aparecía
  // ocupada y, tras un corte, la pantalla quedaba con lo viejo.
  describe('el plano del salón se mantiene al día', () => {
    const OCUPADA_2 = () => mesa('m2', '2', 'ocupada')

    it('una mesa cobrada se libera, igual que una cerrada', async () => {
      sesionesApi.getActiva.mockResolvedValue(sesion('ses-2'))
      await abrirConMesas([OCUPADA_2()])
      expect(await screen.findByText(/12.500/)).toBeInTheDocument()

      recibir('sesion:cobrada', { sesionId: 'ses-2' })

      expect(screen.queryByText(/12.500/)).not.toBeInTheDocument()
    })

    it.each(['sesion:abierta', 'connect'])('con %s (una mesa que se abre, o al volver de un corte) vuelve a pedir las mesas', async (evento) => {
      await abrirConMesas([mesa('m1', '1', 'libre')])
      if (evento === 'connect') recibir('disconnect', 'transport close')
      mesasApi.getAll.mockResolvedValue([mesa('m1', '1', 'ocupada')])
      sesionesApi.getActiva.mockResolvedValue(sesion('ses-1'))

      recibir(evento, evento === 'connect' ? undefined : { sesionId: 'ses-1', mesaId: 'm1' })

      expect(await screen.findByText(/12.500/)).toBeInTheDocument()
      expect(mesasApi.getAll).toHaveBeenCalledTimes(2)
      expect(llamadosApi.getAll).toHaveBeenCalledTimes(evento === 'connect' ? 2 : 1)
    })

    it('la primera conexión no vuelve a pedir nada: ya se pidió al abrir', async () => {
      await abrirConMesas([mesa('m1', '1', 'libre')])

      recibir('connect')

      expect(mesasApi.getAll).toHaveBeenCalledTimes(1)
    })

    it('el detalle abierto sigue a su mesa: si al volver a pedirlas está libre, lo dice y no deja cerrar', async () => {
      await abrirConMesas([OCUPADA_2()])
      fireEvent.click(tile('2'))
      await screen.findByText('Pedidos de la sesión')
      mesasApi.getAll.mockResolvedValue([mesa('m2', '2', 'libre')])

      recibir('disconnect', 'transport close')
      recibir('connect')

      expect(await screen.findByText('Mesa disponible')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Cerrar sesión/ })).toBeDisabled()
    })

    it('el detalle de una mesa libre que se abre muestra su sesión', async () => {
      await abrirConMesas([mesa('m2', '2', 'libre')])
      fireEvent.click(tile('2'))
      mesasApi.getAll.mockResolvedValue([OCUPADA_2()])

      recibir('sesion:abierta', { sesionId: 'ses-2', mesaId: 'm2' })

      expect(await screen.findByText('Pedidos de la sesión')).toBeInTheDocument()
    })

    it('con ?mesaId, volver a la grilla no se deshace cuando se vuelven a pedir las mesas', async () => {
      mesasApi.getAll.mockResolvedValue([OCUPADA_2()])
      abrir('/mozo/mesas?mesaId=m2')
      await screen.findByText('Pedidos de la sesión')
      fireEvent.click(document.querySelector('.lucide-chevron-left')!.closest('button')!)

      await act(async () => { socket.handlers.get('sesion:abierta')!({ sesionId: 'x', mesaId: 'y' }) })

      expect(mesasApi.getAll).toHaveBeenCalledTimes(2)
      expect(screen.queryByText('Pedidos de la sesión')).not.toBeInTheDocument()
      expect(tile('2')).toBeInTheDocument()
    })

    it('si dos lecturas se cruzan queda la más nueva, llegue cuando llegue', async () => {
      await abrirConMesas([mesa('m1', '1', 'libre'), mesa('m2', '2', 'libre')])
      let llegarLaPrimera!: (m: Mesa[]) => void
      mesasApi.getAll
        .mockReturnValueOnce(new Promise<Mesa[]>((resolver) => { llegarLaPrimera = resolver }))
        .mockResolvedValueOnce([mesa('m1', '1', 'ocupada'), mesa('m2', '2', 'ocupada')])

      recibir('sesion:abierta', { sesionId: 'ses-1', mesaId: 'm1' })
      await act(async () => { socket.handlers.get('sesion:abierta')!({ sesionId: 'ses-2', mesaId: 'm2' }) })
      await act(async () => { llegarLaPrimera([mesa('m1', '1', 'ocupada'), mesa('m2', '2', 'libre')]) })

      expect(within(tile('2')).getByText('Ocupada')).toBeInTheDocument()
    })

    it('si la primera lectura se cruza con un aviso, la carga termina igual', async () => {
      let llegarLaPrimera!: (m: Mesa[]) => void
      mesasApi.getAll
        .mockReturnValueOnce(new Promise<Mesa[]>((resolver) => { llegarLaPrimera = resolver }))
        .mockResolvedValueOnce([mesa('m1', '1', 'ocupada')])
      abrir()
      expect(screen.getByText('Cargando mesas...')).toBeInTheDocument()

      await act(async () => { socket.handlers.get('sesion:abierta')!({ sesionId: 'ses-1', mesaId: 'm1' }) })
      await act(async () => { llegarLaPrimera([mesa('m1', '1', 'libre')]) })

      expect(screen.queryByText('Cargando mesas...')).not.toBeInTheDocument()
      expect(within(tile('1')).getByText('Ocupada')).toBeInTheDocument()
    })

    it('cuando otro mozo atiende un llamado, vuelve a pedir los llamados', async () => {
      await abrirConMesas([mesa('m1', '1', 'libre')])

      recibir('waiter:attended', { llamadoId: 'll-1', sesionId: 'ses-1' })

      expect(llamadosApi.getAll).toHaveBeenCalledTimes(2)
    })
  })

  it('sin restaurante no consulta ni se conecta; el encabezado vuelve al panel', () => {
    reiniciarContexto()

    abrir()

    expect(mesasApi.getAll).not.toHaveBeenCalled()
    expect(io).not.toHaveBeenCalled()
    fireEvent.click(document.querySelector('.lucide-chevron-left')!.closest('button')!)
    expect(screen.getByText('destino /mozo')).toBeInTheDocument()
  })

  describe('grilla', () => {
    it('muestra las mesas con la sesión de las ocupadas y el aviso de llamado', async () => {
      llamadosApi.getAll.mockResolvedValue([llamado('2')])
      await abrirConMesas()

      expect(within(tile('1')).getByText('Libre')).toBeInTheDocument()
      expect(within(tile('1')).getByText('Mesa disponible')).toBeInTheDocument()
      expect(await within(tile('2')).findByText('3 clientes')).toBeInTheDocument()
      expect(within(tile('2')).getByText('1h 15m')).toBeInTheDocument()
      expect(within(tile('2')).getByText('$12.500')).toBeInTheDocument()
      expect(await within(tile('2')).findByText('Llamado al mozo')).toBeInTheDocument()
    })

    it('una ocupada sin sesión dice "Cargando..."; con un cliente y minutos', async () => {
      sesionesApi.getActiva.mockResolvedValueOnce(null as never).mockResolvedValueOnce(sesion('ses-3', { cantidadClientes: 1, creadaEn: new Date(Date.now() - 5 * 60000).toISOString() }))
      await abrirConMesas([OCUPADA, mesa('m3', '3', 'ocupada')])

      expect(within(tile('2')).getByText('Cargando...')).toBeInTheDocument()
      expect(within(tile('3')).getByText('1 cliente')).toBeInTheDocument()
      expect(within(tile('3')).getByText('5 min')).toBeInTheDocument()
    })

    it('mientras carga lo dice; sin mesas lo avisa; si los llamados fallan no pasa nada', async () => {
      llamadosApi.getAll.mockRejectedValue(new Error('caído'))
      mesasApi.getAll.mockResolvedValue([])

      abrir()

      expect(screen.getByText('Cargando mesas...')).toBeInTheDocument()
      expect(await screen.findByText('Sin mesas asignadas a este restaurante.')).toBeInTheDocument()
    })

    // Sin reintento ni timeout: la pantalla muestra el mensaje del error tal cual y se queda ahí.
    // ApiError lleva el mensaje que arma authFetch: el `message` del cuerpo (Nest responde 500 con
    // "Internal server error") o "Error <status>" si el cuerpo no lo trae.
    it.each([
      ['la red no responde', new TypeError('Failed to fetch'), 'Failed to fetch'],
      ['el backend responde 500', new ApiError('Internal server error', 500), 'Internal server error'],
      ['el backend responde 503', new ApiError('Error 503', 503), 'Error 503'],
    ])('si la carga falla porque %s muestra el mensaje del error', async (_caso, error, mensaje) => {
      mesasApi.getAll.mockRejectedValue(error)

      abrir()

      expect(await screen.findByText(mensaje)).toBeInTheDocument()
      expect(screen.queryByText('Cargando mesas...')).not.toBeInTheDocument()
    })

    it('si la carga falla con algo que no es un Error muestra un mensaje genérico', async () => {
      mesasApi.getAll.mockRejectedValue('raro')

      abrir()

      expect(await screen.findByText('Error al cargar mesas')).toBeInTheDocument()
    })

    it('cada 30 s vuelve a pedir sesiones y llamados', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      await abrirConMesas()
      await vi.waitFor(() => expect(sesionesApi.getActiva).toHaveBeenCalledTimes(1))

      await act(async () => { await vi.advanceTimersByTimeAsync(30000) })

      expect(sesionesApi.getActiva).toHaveBeenCalledTimes(2)
      expect(llamadosApi.getAll).toHaveBeenCalledTimes(2)
    })
  })

  describe('tiempo real', () => {
    it('se conecta con el token, entra como mozo, recarga los llamados y se desconecta al salir', async () => {
      mesasApi.getAll.mockResolvedValue([])
      const { unmount } = abrir()

      expect(io).toHaveBeenCalledWith(expect.stringMatching(/\/ws$/), { transports: ['websocket'], auth: expect.any(Function) })
      recibir('connect')
      expect(socket.emit).toHaveBeenCalledWith('mozo:join', { restauranteId: 'rest-1' })
      recibir('waiter:called')
      expect(llamadosApi.getAll).toHaveBeenCalledTimes(2)

      unmount()
      expect(socket.disconnect).toHaveBeenCalled()
    })

    it.each(['sesion:cerrada', 'session:closed'])('"%s" libera la mesa de esa sesión', async (evento) => {
      await abrirConMesas()
      await within(tile('2')).findByText('3 clientes')

      recibir(evento, { sesionId: 'ses-2' })

      expect(within(tile('2')).getByText('Libre')).toBeInTheDocument()
      recibir(evento, { sesionId: 'otra' })
      expect(within(tile('1')).getByText('Libre')).toBeInTheDocument()
    })
  })

  describe('detalle', () => {
    async function abrirMesa(numero = '2') {
      await abrirConMesas()
      await within(tile('2')).findByText('3 clientes')
      fireEvent.click(tile(numero))
    }

    it('una mesa ocupada muestra tiempo, clientes, total y los pedidos con sus ítems', async () => {
      await abrirMesa()

      expect(await screen.findByText('Pedidos de la sesión')).toBeInTheDocument()
      expect(screen.getByText('Mesa 2')).toBeInTheDocument()
      expect(screen.getByText('#ABCDEF')).toBeInTheDocument()
      expect(screen.getByText('● Listo')).toBeInTheDocument()
      expect(screen.getByText('● Pendiente')).toBeInTheDocument()
      expect(screen.getByText('sin Cebolla')).toBeInTheDocument()
      expect(screen.getByText('+ Queso')).toBeInTheDocument()
    })

    // B-129: con la red lenta, la respuesta de la mesa que se tocó antes podía dibujarse bajo el título de la otra
    it('si llega tarde la sesión de otra mesa, no se dibuja bajo la mesa elegida', async () => {
      let tarde: (s: SesionActivaRico | null) => void = () => {}
      await abrirConMesas([mesa('m2', '2', 'ocupada'), mesa('m5', '5', 'ocupada')])
      await within(tile('2')).findByText('3 clientes')
      sesionesApi.getActiva
        .mockReturnValueOnce(new Promise((r) => { tarde = r }))
        .mockResolvedValueOnce(sesion('ses-5', { pedidos: [] }))

      fireEvent.click(tile('2'))
      fireEvent.click(document.querySelector('.lucide-chevron-left')!.closest('button')!) // vuelve a la grilla sin esperar
      fireEvent.click(tile('5'))
      expect(await screen.findByText('Sin pedidos aún.')).toBeInTheDocument()
      await act(async () => { tarde(sesion('ses-2')) })

      expect(screen.getByText('Mesa 5')).toBeInTheDocument()
      expect(screen.getByText('Sin pedidos aún.')).toBeInTheDocument()
      expect(screen.queryByText('#ABCDEF')).not.toBeInTheDocument()
    })

    it('mientras carga la sesión lo dice; sin pedidos o sin sesión también', async () => {
      let entregar: (s: SesionActivaRico | null) => void = () => {}
      await abrirConMesas()
      sesionesApi.getActiva.mockReturnValueOnce(new Promise((r) => { entregar = r }))

      fireEvent.click(tile('2'))
      expect(screen.getByText('Cargando sesión...')).toBeInTheDocument()
      await act(async () => { entregar(sesion('ses-2', { pedidos: [] })) })
      expect(screen.getByText('Sin pedidos aún.')).toBeInTheDocument()
    })

    it('si no se puede leer la sesión dice que no hay información', async () => {
      await abrirConMesas()
      sesionesApi.getActiva.mockRejectedValueOnce(new Error('403'))

      fireEvent.click(tile('2'))

      expect(await screen.findByText('Sin información de sesión.')).toBeInTheDocument()
    })

    it('una mesa libre no deja cerrar; "Tomar pedido" lleva a la toma con la mesa; volver regresa', async () => {
      await abrirConMesas()
      fireEvent.click(tile('1'))

      expect(screen.getByText('Mesa disponible')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Cerrar sesión/ })).toBeDisabled()
      fireEvent.click(document.querySelector('.lucide-chevron-left')!.closest('button')!)
      expect(screen.getByText('Mesa disponible', { selector: 'span, p' })).toBeInTheDocument()

      fireEvent.click(tile('1'))
      fireEvent.click(screen.getByRole('button', { name: /Tomar pedido/ }))
      expect(screen.getByText('destino /mozo/toma-pedidos?mesaId=m1')).toBeInTheDocument()
    })

    it('cerrar la sesión pide confirmación; si se cancela no hace nada', async () => {
      vi.spyOn(window, 'confirm').mockReturnValue(false)
      await abrirMesa()

      fireEvent.click(await screen.findByRole('button', { name: /Cerrar sesión/ }))

      expect(window.confirm).toHaveBeenCalledWith('¿Cerrar la sesión de Mesa 2?')
      expect(sesionesApi.cerrar).not.toHaveBeenCalled()
    })

    it('al confirmar cierra la sesión, libera la mesa y vuelve a la grilla', async () => {
      vi.spyOn(window, 'confirm').mockReturnValue(true)
      sesionesApi.cerrar.mockResolvedValue({ ok: true } as never)
      await abrirMesa()

      fireEvent.click(await screen.findByRole('button', { name: /Cerrar sesión/ }))

      await vi.waitFor(() => expect(within(tile('2')).getByText('Libre')).toBeInTheDocument())
      expect(sesionesApi.cerrar).toHaveBeenCalledWith('m2')
    })

    it('si cerrar falla avisa con el error', async () => {
      vi.spyOn(window, 'confirm').mockReturnValue(true)
      const aviso = vi.spyOn(window, 'alert').mockImplementation(() => {})
      sesionesApi.cerrar.mockRejectedValueOnce(new Error('Tiene un cobro pendiente')).mockRejectedValueOnce('raro')
      await abrirMesa()
      await screen.findByText('Pedidos de la sesión')

      fireEvent.click(screen.getByRole('button', { name: /Cerrar sesión/ }))
      await vi.waitFor(() => expect(aviso).toHaveBeenCalledWith('Tiene un cobro pendiente'))
      fireEvent.click(screen.getByRole('button', { name: /Cerrar sesión/ }))
      await vi.waitFor(() => expect(aviso).toHaveBeenCalledWith('Error al cerrar sesión'))
    })

    it('si la sesión abierta en el detalle se cierra por socket, se limpia', async () => {
      await abrirMesa()
      await screen.findByText('Pedidos de la sesión')

      recibir('sesion:cerrada', { sesionId: 'ses-2' })

      expect(screen.getByText('Sin información de sesión.')).toBeInTheDocument()
    })

    it('abrir el detalle no reabre el socket', async () => {
      await abrirMesa()
      await screen.findByText('Pedidos de la sesión')

      expect(io).toHaveBeenCalledTimes(1)
      expect(socket.disconnect).not.toHaveBeenCalled()
    })

    it('con ?mesaId abre esa mesa directamente', async () => {
      // No usa abrirConMesas: espera la grilla, que con ?mesaId se reemplaza por el detalle apenas llegan las mesas.
      mesasApi.getAll.mockResolvedValue([LIBRE, OCUPADA])
      abrir('/mozo/mesas?mesaId=m2')

      expect(await screen.findByText('Pedidos de la sesión')).toBeInTheDocument()
    })
  })

  describe('aviso de mesas filtradas', () => {
    const aviso = () => screen.queryByText('Con el turno abierto ves tus mesas y las que no tienen mozo asignado.')

    it('un MOZO con turno abierto lo ve', async () => {
      cajasApi.mockResolvedValue({ cajas: [{ cajaId: 'caja-1', nombre: 'Caja 1' }] })
      mesasApi.getAll.mockResolvedValue([LIBRE])
      abrir()

      expect(await screen.findByText('Con el turno abierto ves tus mesas y las que no tienen mozo asignado.')).toBeInTheDocument()
    })

    it('sin turno abierto no aparece', async () => {
      cajasApi.mockResolvedValue({ cajas: [] })
      mesasApi.getAll.mockResolvedValue([LIBRE])
      abrir()
      await vi.waitFor(() => expect(cajasApi).toHaveBeenCalled())
      await act(async () => {})

      expect(useCajasStore.getState().cajas).toEqual([])
      expect(aviso()).not.toBeInTheDocument()
    })

    it('un JEFE_SALON con turno abierto no lo ve', async () => {
      reiniciarContexto()
      montarContexto(perfilDeJefeSalon('rest-1'))
      cajasApi.mockResolvedValue({ cajas: [{ cajaId: 'caja-1', nombre: 'Caja 1' }] })
      mesasApi.getAll.mockResolvedValue([LIBRE])
      abrir()
      await vi.waitFor(() => expect(useCajasStore.getState().cajas).toHaveLength(1))
      await act(async () => {})

      expect(aviso()).not.toBeInTheDocument()
    })
  })
})
