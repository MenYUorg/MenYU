// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConfirmarAccion } from './ConfirmarAccion'

afterEach(cleanup)

function abrir({ cancelar }: { cancelar?: string } = {}) {
  const onConfirmar = vi.fn()
  const onCancelar = vi.fn()
  render(
    <ConfirmarAccion
      titulo="¿Salir de la comanda?"
      texto="Todavía no la enviaste a cocina."
      confirmar="Sí, salir"
      cancelar={cancelar}
      onConfirmar={onConfirmar}
      onCancelar={onCancelar}
    />,
  )
  return { onConfirmar, onCancelar }
}

describe('ConfirmarAccion', () => {
  it('es un diálogo con su título y su texto, para el lector de pantalla', () => {
    abrir()

    const dialogo = screen.getByRole('alertdialog', { name: '¿Salir de la comanda?' })
    expect(dialogo).toHaveAccessibleDescription('Todavía no la enviaste a cocina.')
    expect(dialogo).toHaveAttribute('aria-modal', 'true')
  })

  it('"Sí, salir" confirma y el otro botón se arrepiente (por defecto dice "Cancelar")', () => {
    const { onConfirmar, onCancelar } = abrir()

    fireEvent.click(screen.getByRole('button', { name: 'Sí, salir' }))
    expect(onConfirmar).toHaveBeenCalledTimes(1)
    expect(onCancelar).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(onCancelar).toHaveBeenCalledTimes(1)
  })

  it('el botón de arrepentirse puede decir otra cosa', () => {
    abrir({ cancelar: 'Seguir pidiendo' })

    expect(screen.getByRole('button', { name: 'Seguir pidiendo' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancelar' })).not.toBeInTheDocument()
  })

  it('el foco arranca en el botón seguro, no en el que pierde lo cargado', () => {
    abrir()

    expect(screen.getByRole('button', { name: 'Cancelar' })).toHaveFocus()
  })

  it('Escape y tocar el fondo se arrepienten; tocar adentro de la tarjeta no', () => {
    const { onCancelar, onConfirmar } = abrir()

    fireEvent.click(screen.getByRole('alertdialog'))
    expect(onCancelar).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('alertdialog').parentElement as HTMLElement)
    expect(onCancelar).toHaveBeenCalledTimes(1)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onCancelar).toHaveBeenCalledTimes(2)
    expect(onConfirmar).not.toHaveBeenCalled()
  })

  it('Tab y Mayús+Tab no sacan el foco de la confirmación: pasan de un botón al otro', () => {
    abrir()
    const cancelar = screen.getByRole('button', { name: 'Cancelar' })
    const confirmar = screen.getByRole('button', { name: 'Sí, salir' })

    fireEvent.keyDown(cancelar, { key: 'Tab' })
    expect(confirmar).toHaveFocus()
    fireEvent.keyDown(confirmar, { key: 'Tab' })
    expect(cancelar).toHaveFocus()
    fireEvent.keyDown(cancelar, { key: 'Tab', shiftKey: true })
    expect(confirmar).toHaveFocus()
    fireEvent.keyDown(confirmar, { key: 'Tab', shiftKey: true })
    expect(cancelar).toHaveFocus()
  })

  it('otras teclas no se tocan', () => {
    abrir()
    const cancelar = screen.getByRole('button', { name: 'Cancelar' })

    fireEvent.keyDown(cancelar, { key: 'a' })

    expect(cancelar).toHaveFocus()
  })

  it('al cerrarse, el foco vuelve al botón que la abrió', () => {
    function Pantalla() {
      const [abierta, setAbierta] = useState(false)
      return (
        <>
          <button onClick={() => setAbierta(true)}>Volver</button>
          {abierta && (
            <ConfirmarAccion titulo="¿Salir?" texto="Se pierde." confirmar="Sí" onConfirmar={() => setAbierta(false)} onCancelar={() => setAbierta(false)} />
          )}
        </>
      )
    }
    render(<Pantalla />)
    const volver = screen.getByRole('button', { name: 'Volver' })
    volver.focus()
    fireEvent.click(volver)
    expect(screen.getByRole('button', { name: 'Cancelar' })).toHaveFocus()

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(volver).toHaveFocus()
  })
})
