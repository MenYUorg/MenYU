import { act, render, screen } from '@testing-library/react'
import { socketDePrueba } from '../test/socket'
import { useConexionStore, vigilarConexion } from '../utils/conexion'
import { AvisoSinConexion } from './AvisoSinConexion'

describe('AvisoSinConexion', () => {
  beforeEach(() => useConexionStore.setState({ caidos: new Set() }))

  it('con conexión no muestra nada', () => {
    render(<AvisoSinConexion />)

    expect(screen.queryByText(/Sin conexión/)).not.toBeInTheDocument()
  })

  it('aparece cuando se corta y desaparece solo al reconectar', () => {
    const socket = socketDePrueba()
    vigilarConexion(socket)
    render(<AvisoSinConexion />)

    act(() => socket.llega('disconnect', 'transport close'))
    expect(screen.getByRole('status')).toHaveTextContent('Sin conexión')

    act(() => socket.llega('connect'))
    expect(screen.queryByText(/Sin conexión/)).not.toBeInTheDocument()
  })

  it('dice qué está pasando, no solo el color: puede haber pedidos que todavía no se ven', () => {
    const socket = socketDePrueba()
    vigilarConexion(socket)
    render(<AvisoSinConexion />)

    act(() => socket.llega('disconnect', 'transport close'))

    expect(screen.getByRole('status')).toHaveTextContent('Sin conexión: puede haber novedades que todavía no se ven. Reconectando…')
  })
})
