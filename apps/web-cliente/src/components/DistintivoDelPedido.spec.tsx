import { render, screen } from '@testing-library/react'
import { C as TEMA } from '../theme'
import { DistintivoDelPedido } from './DistintivoDelPedido'

// El distintivo de "Mis pedidos": el de los cinco estados del pedido ("Enviado a cocina", "En preparación", "Listo para servir",
// "Entregado", "Cancelado") y, con otro tono, el "Modificado" de un plato que el mozo cambió. Es UN solo componente: lo que
// cambia entre un uso y otro es el texto y, en "Modificado", el color.

describe('DistintivoDelPedido', () => {
  it('lleva el texto que se le da', () => {
    render(<DistintivoDelPedido>En preparación</DistintivoDelPedido>)

    expect(screen.getByText('En preparación')).toBeInTheDocument()
  })

  it('por defecto es el distintivo de los estados: coral oscuro sobre el rosado, como siempre', () => {
    render(<DistintivoDelPedido>Cancelado</DistintivoDelPedido>)

    expect(screen.getByText('Cancelado')).toHaveStyle({ background: TEMA.orangeSoft, color: TEMA.orangeText })
  })

  it('con el tono "aviso" cambia solo los colores (ámbar), no la forma ni la tipografía', () => {
    render(
      <>
        <DistintivoDelPedido>Cancelado</DistintivoDelPedido>
        <DistintivoDelPedido tono="aviso">Modificado</DistintivoDelPedido>
      </>,
    )
    const estado = screen.getByText('Cancelado')
    const aviso = screen.getByText('Modificado')

    expect(aviso).toHaveStyle({ background: TEMA.amberSoft, color: TEMA.amberText })
    for (const propiedad of ['fontFamily', 'fontWeight', 'fontSize', 'padding', 'borderRadius'] as const) {
      expect(aviso.style[propiedad]).toBe(estado.style[propiedad])
    }
  })

  it('es un elemento en línea, sin rol propio: el texto es lo que se lee (el estado no depende del color)', () => {
    render(<DistintivoDelPedido tono="aviso">Modificado</DistintivoDelPedido>)

    expect(screen.getByText('Modificado').tagName).toBe('SPAN')
    expect(screen.getByText('Modificado')).not.toHaveAttribute('role')
  })
})
