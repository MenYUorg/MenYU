import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AsistenteDeLaCarta } from './BotonDelAsistente'

// Mientras el chat baja (es otro chunk), la hoja de "Abriendo el asistente…" es un diálogo modal como el chat: tiene el foco,
// un estado que se anuncia, un botón para cerrarla y Esc la cierra (A7 de docs/a11y/auditoria-general.md). Acá el chat
// "baja" cuando el test lo libera; en AsistenteDeLaCarta.spec.tsx baja de una vez.

/** Un chat que tarda en bajar: `liberar()` lo deja bajar. */
function chatQueTarda() {
  let liberar!: () => void
  const espera = new Promise<void>((resolver) => {
    liberar = resolver
  })
  return { liberar, cargar: () => espera.then(() => ({ default: () => <p>El chat ya bajó</p> })) }
}

/** Un chat que no baja: `fallar()` hace fallar la descarga cuando el test quiere. */
function chatQueFalla() {
  let fallar!: () => void
  const espera = new Promise<never>((_resolver, rechazar) => {
    fallar = () => rechazar(new Error('Failed to fetch dynamically imported module'))
  })
  return { fallar, cargar: vi.fn(() => espera) }
}

function renderCarta(cargarElChat: Parameters<typeof AsistenteDeLaCarta>[0]['cargarElChat']) {
  const alCambiar = vi.fn()
  render(
    <AsistenteDeLaCarta restauranteId="rest-1" nombreRestaurante="La Parrilla" habilitado conCarrito={false} onAbiertoChange={alCambiar} cargarElChat={cargarElChat} />,
  )
  return { alCambiar, boton: screen.getByRole('button', { name: 'Asistente' }) }
}

describe('AsistenteDeLaCarta: la hoja mientras baja el chat', () => {
  it('es un diálogo con el foco adentro, un estado que se anuncia y un botón de cerrar; Esc la cierra y el foco vuelve al botón', async () => {
    const { alCambiar, boton } = renderCarta(chatQueTarda().cargar)

    await userEvent.click(boton)

    const hoja = await screen.findByRole('dialog', { name: 'Asistente' })
    expect(hoja).toHaveFocus()
    expect(within(hoja).getByText('Abriendo el asistente…')).toHaveAttribute('role', 'status')
    expect(within(hoja).getByRole('button', { name: 'Cerrar' })).toBeInTheDocument()
    expect(alCambiar).toHaveBeenLastCalledWith(true)

    await userEvent.keyboard('{Escape}')

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(boton).toHaveFocus()
    expect(alCambiar).toHaveBeenLastCalledWith(false)
  })

  it('"Cerrar" la cierra, y el foco vuelve al botón', async () => {
    const { alCambiar, boton } = renderCarta(chatQueTarda().cargar)
    await userEvent.click(boton)
    const hoja = await screen.findByRole('dialog', { name: 'Asistente' })

    await userEvent.click(within(hoja).getByRole('button', { name: 'Cerrar' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(boton).toHaveFocus()
    expect(alCambiar).toHaveBeenLastCalledWith(false)
  })

  it('tocar el fondo también la cierra', async () => {
    const { boton } = renderCarta(chatQueTarda().cargar)
    await userEvent.click(boton)
    const hoja = await screen.findByRole('dialog', { name: 'Asistente' })

    await userEvent.click(hoja.previousElementSibling as HTMLElement)

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(boton).toHaveFocus()
  })

  // B-101: la hoja se cerró y, mucho después, la descarga falló: el aviso aparecía de golpe, con el fondo oscuro y el foco.
  it('si se la cerró y después falla la descarga, no aparece ningún aviso ni se lleva el foco; el próximo toque lo intenta de nuevo', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { fallar, cargar } = chatQueFalla()
    const { boton, alCambiar } = renderCarta(cargar)
    await userEvent.click(boton)
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Asistente' })).getByRole('button', { name: 'Cerrar' }))
    expect(boton).toHaveFocus()
    const intentos = cargar.mock.calls.length
    alCambiar.mockClear()

    await act(async () => fallar())

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(boton).toHaveFocus()
    expect(alCambiar).not.toHaveBeenCalled()

    // Un toque nuevo baja el chat de nuevo dos veces: al apoyar el dedo (precarga) y al armar el chat nuevo. Si no se hubiera
    // descartado el roto, el chat viejo (con su error) no volvería a pedir nada y quedaría solo la precarga.
    await userEvent.click(boton)
    expect(cargar.mock.calls.length).toBeGreaterThanOrEqual(intentos + 2)
    vi.restoreAllMocks()
  })

  it('cuando termina de bajar, la hoja deja su lugar al chat', async () => {
    const { cargar, liberar } = chatQueTarda()
    const { boton } = renderCarta(cargar)
    await userEvent.click(boton)
    expect(await screen.findByText('Abriendo el asistente…')).toBeInTheDocument()

    liberar()

    expect(await screen.findByText('El chat ya bajó')).toBeInTheDocument()
    expect(screen.queryByText('Abriendo el asistente…')).not.toBeInTheDocument()
  })
})
