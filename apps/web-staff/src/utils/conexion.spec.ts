import { useConexionStore, vigilarConexion } from './conexion'
import { socketDePrueba } from '../test/socket'

// B-26 de docs/calidad/revision-bugs: ninguna pantalla se enteraba de que perdía la conexión ni volvía a pedir los datos al
// recuperarla. En la cocina, un pedido que pasaba a preparación durante un corte no se veía y nadie sabía que estaba ciega.

const hayAviso = () => useConexionStore.getState().caidos.size > 0

describe('vigilarConexion', () => {
  beforeEach(() => useConexionStore.setState({ caidos: new Set() }))

  it('al arrancar, antes de conectar, no avisa nada', () => {
    vigilarConexion(socketDePrueba())

    expect(hayAviso()).toBe(false)
  })

  it('la primera conexión no es una reconexión: no vuelve a pedir nada', () => {
    const socket = socketDePrueba()
    const alReconectar = vi.fn()
    vigilarConexion(socket, alReconectar)

    socket.llega('connect')

    expect(alReconectar).not.toHaveBeenCalled()
    expect(hayAviso()).toBe(false)
  })

  it('si se cae avisa, y al volver deja de avisar y pide los datos de nuevo', () => {
    const socket = socketDePrueba()
    const alReconectar = vi.fn()
    vigilarConexion(socket, alReconectar)
    socket.llega('connect')

    socket.llega('disconnect', 'transport close')
    expect(hayAviso()).toBe(true)
    expect(alReconectar).not.toHaveBeenCalled()

    socket.llega('connect')
    expect(hayAviso()).toBe(false)
    expect(alReconectar).toHaveBeenCalledTimes(1)
  })

  it('si no llega a conectar nunca (se abrió la pantalla sin red) también avisa, y al conectar pide los datos', () => {
    const socket = socketDePrueba()
    const alReconectar = vi.fn()
    vigilarConexion(socket, alReconectar)

    socket.llega('connect_error')
    expect(hayAviso()).toBe(true)

    socket.llega('connect')
    expect(hayAviso()).toBe(false)
    expect(alReconectar).toHaveBeenCalledTimes(1)
  })

  it('varios intentos fallidos seguidos son un solo corte: al volver pide los datos una vez', () => {
    const socket = socketDePrueba()
    const alReconectar = vi.fn()
    vigilarConexion(socket, alReconectar)
    socket.llega('disconnect', 'transport close')
    socket.llega('connect_error')
    socket.llega('connect_error')

    socket.llega('connect')

    expect(alReconectar).toHaveBeenCalledTimes(1)
  })

  it('cortarla a propósito (salir de la pantalla, cambiar de restaurante) no avisa', () => {
    const socket = socketDePrueba()
    vigilarConexion(socket)
    socket.llega('connect')

    socket.llega('disconnect', 'io client disconnect')

    expect(hayAviso()).toBe(false)
  })

  it('al dejar de vigilar se sacan los oyentes y el aviso de ese socket', () => {
    const socket = socketDePrueba()
    const dejar = vigilarConexion(socket)
    socket.llega('disconnect', 'transport close')

    dejar()

    expect(hayAviso()).toBe(false)
    expect(socket.oyentes('connect')).toHaveLength(0)
    expect(socket.oyentes('disconnect')).toHaveLength(0)
    expect(socket.oyentes('connect_error')).toHaveLength(0)
  })

  it('con dos conexiones, se avisa mientras alguna esté caída', () => {
    const uno = socketDePrueba()
    const otro = socketDePrueba()
    vigilarConexion(uno)
    vigilarConexion(otro)
    uno.llega('disconnect', 'transport close')
    otro.llega('disconnect', 'transport close')

    uno.llega('connect')
    expect(hayAviso()).toBe(true)

    otro.llega('connect')
    expect(hayAviso()).toBe(false)
  })
})
