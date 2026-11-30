import {
  cerrarSesion,
  disconnect,
  joinRestauranteComoCocina,
  joinRestauranteComoMozo,
  onMozoCalled,
  onPedidoActualizado,
  onPedidoEditado,
  onPedidoNuevo,
  onLlamadoAtendido,
  onReconectado,
  onSesionAbierta,
  onSesionCerrada,
  onSesionCobrada,
  onSesionQuierePagar,
} from './socket'
import { useConexionStore } from '../utils/conexion'
import { logoutSimulado, reiniciarSesionDePrueba, sesionDePrueba } from '../test/authClient'

vi.mock('@menyu/auth-client', async () => (await import('../test/authClient')).moduloSimulado())

// `vi.mock` se eleva arriba de todo, así que el socket falso se define con `vi.hoisted` para existir antes.
const { ioFalso, socketFalso } = vi.hoisted(() => {
  const socketFalso = {
    connected: false,
    emit: vi.fn(),
    once: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
    disconnect: vi.fn(),
  }
  return { socketFalso, ioFalso: vi.fn(() => socketFalso) }
})

vi.mock('socket.io-client', () => ({ io: ioFalso, Socket: class {} }))

beforeEach(() => {
  // El socket es un singleton del módulo: `disconnect()` lo descarta para que cada test abra su propia conexión.
  disconnect()
  socketFalso.connected = false
  ioFalso.mockClear()
  socketFalso.emit.mockClear()
  socketFalso.once.mockClear()
  socketFalso.on.mockClear()
  socketFalso.off.mockClear()
  socketFalso.disconnect.mockClear()
  reiniciarSesionDePrueba()
})

/** Dispara el `connect` que el módulo registró al crear la conexión. */
function conectar() {
  socketFalso.connected = true
  for (const [evento, fn] of socketFalso.on.mock.calls) {
    if (evento === 'connect') (fn as () => void)()
  }
}

describe('el socket de web-staff', () => {
  it('conecta con `auth`, que le entrega el token de la sesión al handshake', async () => {
    sesionDePrueba.token = 'token-del-mozo'
    joinRestauranteComoMozo('rest-1')

    expect(ioFalso).toHaveBeenCalledTimes(1)
    const [, opciones] = ioFalso.mock.calls[0] as unknown as [string, { auth: (cb: (datos: object) => void) => void }]
    expect(opciones).toEqual({ transports: ['websocket'], auth: expect.any(Function) })

    const cb = vi.fn()
    opciones.auth(cb)
    await vi.waitFor(() => expect(cb).toHaveBeenCalledWith({ token: 'token-del-mozo' }))
  })

  it('reusa la misma conexión para el mozo y para la cocina', () => {
    joinRestauranteComoMozo('rest-1')
    joinRestauranteComoCocina('rest-1')

    expect(ioFalso).toHaveBeenCalledTimes(1)
  })

  it('si ya está conectado, se une al restaurante al instante', () => {
    socketFalso.connected = true

    joinRestauranteComoMozo('rest-1')

    expect(socketFalso.emit).toHaveBeenCalledWith('mozo:join', { restauranteId: 'rest-1' })
  })

  it('si todavía no conectó, se une al restaurante recién al conectar', () => {
    joinRestauranteComoCocina('rest-1')

    expect(socketFalso.emit).not.toHaveBeenCalled()
    conectar()
    expect(socketFalso.emit).toHaveBeenCalledWith('cocina:join', { restauranteId: 'rest-1' })
  })

  it('al reconectar vuelve a entrar a la sala: el socket nuevo del servidor no está en ninguna', () => {
    joinRestauranteComoMozo('rest-1')
    conectar()
    socketFalso.emit.mockClear()

    // Una caída de red: socket.io reconecta solo y avisa de nuevo.
    conectar()

    expect(socketFalso.emit).toHaveBeenCalledWith('mozo:join', { restauranteId: 'rest-1' })
  })

  it('al reconectar entra con los dos roles si estaba en los dos', () => {
    joinRestauranteComoMozo('rest-1')
    joinRestauranteComoCocina('rest-1')
    conectar()
    socketFalso.emit.mockClear()

    conectar()

    expect(socketFalso.emit).toHaveBeenCalledWith('mozo:join', { restauranteId: 'rest-1' })
    expect(socketFalso.emit).toHaveBeenCalledWith('cocina:join', { restauranteId: 'rest-1' })
  })

  it('sin haber entrado a ninguna sala, conectar no emite nada', () => {
    onMozoCalled(vi.fn())

    conectar()

    expect(socketFalso.emit).not.toHaveBeenCalled()
  })

  it.each([
    ['waiter:called', onMozoCalled],
    ['order:new', onPedidoNuevo],
    ['order:updated', onPedidoActualizado],
    ['order:edited', onPedidoEditado],
    ['sesion:quierePagar', onSesionQuierePagar],
    ['sesion:cobrada', onSesionCobrada],
    ['waiter:attended', onLlamadoAtendido],
    ['sesion:cerrada', onSesionCerrada],
    ['sesion:abierta', onSesionAbierta],
  ] as const)('%s se escucha y se puede dejar de escuchar', (evento, suscribir) => {
    const oyente = vi.fn()

    // Cada `on*` recibe el dato de su evento; acá solo importa a qué canal se engancha y que devuelva la baja.
    const desuscribir = (suscribir as (cb: unknown) => () => void)(oyente)

    expect(socketFalso.on).toHaveBeenCalledWith(evento, oyente)
    desuscribir()
    expect(socketFalso.off).toHaveBeenCalledWith(evento, oyente)
  })

  // B-26: las pantallas que usan esta conexión vuelven a pedir los datos al recuperarla, y se avisa mientras está caída
  describe('cuando se corta la conexión', () => {
    const cortar = (motivo = 'transport close') => {
      socketFalso.connected = false
      for (const [evento, fn] of socketFalso.on.mock.calls) {
        if (evento === 'disconnect') (fn as (m: string) => void)(motivo)
      }
    }
    beforeEach(() => useConexionStore.setState({ caidos: new Set() }))

    it('avisa a quien pidió saber que volvió, recién cuando vuelve', () => {
      const volvio = vi.fn()
      joinRestauranteComoCocina('rest-1')
      onReconectado(volvio)
      conectar()
      expect(volvio).not.toHaveBeenCalled()

      cortar()
      expect(useConexionStore.getState().caidos.size).toBe(1)
      conectar()

      expect(volvio).toHaveBeenCalledTimes(1)
      expect(useConexionStore.getState().caidos.size).toBe(0)
    })

    it('se puede dejar de escuchar', () => {
      const volvio = vi.fn()
      joinRestauranteComoCocina('rest-1')
      const dejar = onReconectado(volvio)
      conectar()
      dejar()

      cortar()
      conectar()

      expect(volvio).not.toHaveBeenCalled()
    })

    it('desconectar a propósito (cambiar de restaurante o cerrar sesión) no deja el aviso puesto', () => {
      joinRestauranteComoMozo('rest-1')
      conectar()
      cortar()

      disconnect()

      expect(useConexionStore.getState().caidos.size).toBe(0)
    })
  })

  describe('al cambiar de restaurante', () => {
    it('se reconecta, porque el gateway no saca a nadie de la sala anterior', () => {
      socketFalso.connected = true
      joinRestauranteComoMozo('rest-1')

      joinRestauranteComoMozo('rest-2')

      expect(socketFalso.disconnect).toHaveBeenCalledTimes(1)
      expect(ioFalso).toHaveBeenCalledTimes(2)
      expect(socketFalso.emit).toHaveBeenLastCalledWith('mozo:join', { restauranteId: 'rest-2' })
    })

    it('entrar dos veces al mismo restaurante no corta nada', () => {
      socketFalso.connected = true
      joinRestauranteComoMozo('rest-1')

      joinRestauranteComoMozo('rest-1')
      joinRestauranteComoCocina('rest-1')

      expect(socketFalso.disconnect).not.toHaveBeenCalled()
      expect(ioFalso).toHaveBeenCalledTimes(1)
    })

    it('la vista de cocina del otro restaurante también reconecta', () => {
      socketFalso.connected = true
      joinRestauranteComoCocina('rest-1')

      joinRestauranteComoCocina('rest-2')

      expect(socketFalso.disconnect).toHaveBeenCalledTimes(1)
      expect(socketFalso.emit).toHaveBeenLastCalledWith('cocina:join', { restauranteId: 'rest-2' })
    })
  })

  it('cerrar sesión desconecta el socket antes de irse a web-auth', async () => {
    socketFalso.connected = true
    joinRestauranteComoMozo('rest-1')

    await cerrarSesion()

    expect(socketFalso.disconnect).toHaveBeenCalledTimes(1)
    expect(logoutSimulado).toHaveBeenCalledTimes(1)
  })

  it('después de cerrar sesión, la próxima suscripción abre una conexión nueva', async () => {
    joinRestauranteComoMozo('rest-1')
    await cerrarSesion()

    joinRestauranteComoMozo('rest-1')

    expect(ioFalso).toHaveBeenCalledTimes(2)
  })
})
