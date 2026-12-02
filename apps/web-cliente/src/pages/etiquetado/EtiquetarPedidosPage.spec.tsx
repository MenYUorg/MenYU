import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import type { Comensal, ItemEtiquetado } from '../../hooks/useEtiquetado'
import { EtiquetarPedidosPage } from './EtiquetarPedidosPage'
import { axe } from '../../test/axe'

const etiquetar = vi.fn()
const desetiquetar = vi.fn()
const agregarComensal = vi.fn()
const borrarComensal = vi.fn()
let estado: { items: ItemEtiquetado[]; comensales: Comensal[]; loading: boolean; error: string | null }

vi.mock('../../hooks/useEtiquetado', () => ({
  useEtiquetado: (sesionId: string) => ({ ...estado, sesionId, etiquetar, desetiquetar, agregarComensal, borrarComensal }),
}))
vi.mock('../../store/sessionStore', () => ({
  useSessionStore: (selector: (s: { sesionId: string | null }) => unknown) => selector({ sesionId: 'ses-1' }),
}))
vi.mock('../../store/comensalStore', () => ({
  useComensalStore: (selector: (s: { comensalId: string | null }) => unknown) => selector({ comensalId: 'c-yo' }),
}))

const comensal = (id: string, nombre: string, creadoPor: string | null = null): Comensal => ({
  id, sesionId: 'ses-1', clienteId: null, nombre, esOwner: false, creadoPorComensalId: creadoPor, createdAt: '2026-10-18T20:00:00Z',
})
const YO = comensal('c-yo', 'Coty')
const SOL = comensal('c-sol', 'Sol', 'c-yo')
const LUIS = comensal('c-luis', 'Luis', 'c-otro')

const item = (id: string, nombre: string, cantidad: number, precio: number, etiquetas: Comensal[] = []): ItemEtiquetado => ({
  pedidoItemId: id, nombre, cantidad, precioUnitario: precio, etiquetas,
})

function Destino() {
  const { pathname, search } = useLocation()
  return <p>destino {pathname}{search}</p>
}

function abrir(ruta = '/etiquetar') {
  return render(
    <MemoryRouter initialEntries={[ruta]}>
      <Routes>
        <Route path="/etiquetar" element={<EtiquetarPedidosPage />} />
        <Route path="*" element={<Destino />} />
      </Routes>
    </MemoryRouter>,
  )
}

const tarjeta = (nombre: string) => screen.getByText(new RegExp(`^${nombre} ×`)).parentElement!.parentElement as HTMLElement

beforeEach(() => {
  vi.clearAllMocks()
  estado = {
    items: [
      item('pi-1', 'Milanesa', 2, 1500, [YO]),
      item('pi-2', 'Pizza', 1, 3000, [YO, SOL]),
      item('pi-3', 'Agua', 1, 500),
    ],
    comensales: [YO, SOL, LUIS],
    loading: false,
    error: null,
  }
  etiquetar.mockResolvedValue(undefined)
  desetiquetar.mockResolvedValue(undefined)
})

describe('EtiquetarPedidosPage', () => {
  it('mientras carga muestra el encabezado y un indicador; "volver" lleva al menú', () => {
    estado.loading = true

    abrir()

    expect(screen.getByText('Etiquetar pedidos')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Volver al menú' }))
    expect(screen.getByText('destino /menu')).toBeInTheDocument()
  })

  it('si falla la carga muestra el error y "Reintentar" recarga la página', () => {
    estado.error = 'No se pudieron cargar los pedidos'
    const recargar = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload: recargar })

    abrir()

    expect(screen.getByText('No se pudieron cargar los pedidos')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(recargar).toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('sin pedidos invita a ver el menú', () => {
    estado.items = []

    abrir()

    expect(screen.getByText('Todavía no hay pedidos para etiquetar')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Ver el menú' }))
    expect(screen.getByText('destino /menu')).toBeInTheDocument()
  })

  describe('lista', () => {
    it('muestra cada plato con su total, un chip por comensal y el estado de la división', () => {
      abrir()

      expect(screen.getByText('Etiquetá qué pediste vos para calcular tu parte de la cuenta.')).toBeInTheDocument()
      expect(within(tarjeta('Milanesa')).getByText('$ 3.000')).toBeInTheDocument()
      expect(within(tarjeta('Pizza')).getByText('Se divide en partes iguales entre los 2 etiquetados')).toBeInTheDocument()
      expect(within(tarjeta('Agua')).getByText('Sin etiquetar todavía')).toBeInTheDocument()
      expect(within(tarjeta('Agua')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Coty', 'Sol', 'Luis'])
      expect(screen.queryByRole('button', { name: /Armar mensaje/ })).not.toBeInTheDocument()
    })

    // B-126: si el servidor rechaza el toque (por ejemplo, la mesa ya está pagando), el chip no cambia y no se decía nada
    it('si el servidor rechaza una etiqueta, lo dice como alerta y la quita al volver a intentar', async () => {
      etiquetar.mockRejectedValueOnce(new Error('La sesión está congelada: ya empezaron a pagar'))
      abrir()

      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Coty, Agua' })) })

      expect(await screen.findByRole('alert')).toHaveTextContent('La sesión está congelada: ya empezaron a pagar')

      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Coty, Agua' })) })

      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('tocar un chip etiqueta, o desetiqueta si ya estaba; mientras tanto no hace nada', async () => {
      let terminar: () => void = () => {}
      etiquetar.mockReturnValueOnce(new Promise<void>((r) => { terminar = r }))
      abrir()

      fireEvent.click(within(tarjeta('Agua')).getByRole('button', { name: 'Sol, Agua' }))
      expect(etiquetar).toHaveBeenCalledWith('pi-3', 'c-sol')
      const enCurso = within(tarjeta('Agua')).getByRole('button', { name: 'Sol, Agua' })
      expect(enCurso).toHaveTextContent('…')
      expect(enCurso).toHaveAttribute('aria-disabled', 'true')
      fireEvent.click(enCurso)
      expect(etiquetar).toHaveBeenCalledTimes(1)
      await act(async () => { terminar() })
      expect(within(tarjeta('Agua')).getByRole('button', { name: 'Sol, Agua' })).toHaveAttribute('aria-disabled', 'false')

      fireEvent.click(within(tarjeta('Milanesa')).getByRole('button', { name: 'Coty, Milanesa' }))
      await vi.waitFor(() => expect(desetiquetar).toHaveBeenCalledWith('pi-1', 'c-yo'))
    })
  })

  describe('chips y campo del nombre (accesibilidad)', () => {
    const chip = (plato: string, comensalNombre: string) => within(tarjeta(plato)).getByRole('button', { name: `${comensalNombre}, ${plato}` })

    it('cada chip dice a qué plato se refiere: "Coty, Milanesa", y empieza con el texto que se ve', () => {
      abrir()

      expect(within(tarjeta('Pizza')).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Coty, Pizza', 'Sol, Pizza', 'Luis, Pizza'])
      expect(chip('Pizza', 'Sol')).toHaveTextContent('Sol')
    })

    it('el chip expone si el comensal está etiquetado (aria-pressed), y no solo con el color', () => {
      abrir()

      expect(chip('Milanesa', 'Coty')).toHaveAttribute('aria-pressed', 'true')
      expect(chip('Milanesa', 'Sol')).toHaveAttribute('aria-pressed', 'false')
      expect(chip('Pizza', 'Coty')).toHaveAttribute('aria-pressed', 'true')
      expect(chip('Pizza', 'Sol')).toHaveAttribute('aria-pressed', 'true')
      expect(chip('Pizza', 'Luis')).toHaveAttribute('aria-pressed', 'false')
    })

    it('al tocarlo conserva el foco (no se deshabilita), para que el lector diga el estado nuevo', async () => {
      let terminar: () => void = () => {}
      etiquetar.mockReturnValueOnce(new Promise<void>((r) => { terminar = r }))
      abrir()
      const boton = chip('Agua', 'Sol')
      boton.focus()

      fireEvent.click(boton)

      expect(boton).not.toBeDisabled()
      expect(boton).toHaveFocus()
      await act(async () => { terminar() })
      expect(boton).toHaveFocus()
    })

    it('"+ Agregar" lleva el foco al campo del nombre (que tiene su nombre accesible), sin autoFocus al cargar', () => {
      abrir()
      expect(document.body).toHaveFocus()

      fireEvent.click(screen.getByRole('button', { name: '+ Agregar' }))

      const campo = screen.getByRole('textbox', { name: 'Nombre del comensal' })
      expect(campo).toHaveFocus()
      expect(campo).toHaveAttribute('placeholder', 'Nombre')
    })

    it('al cancelar el foco vuelve a "+ Agregar"', () => {
      abrir()
      fireEvent.click(screen.getByRole('button', { name: '+ Agregar' }))

      fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))

      expect(screen.getByRole('button', { name: '+ Agregar' })).toHaveFocus()
    })

    it('al agregar el comensal el foco vuelve a "+ Agregar"', async () => {
      agregarComensal.mockResolvedValue(undefined)
      abrir()
      fireEvent.click(screen.getByRole('button', { name: '+ Agregar' }))
      fireEvent.change(screen.getByRole('textbox', { name: 'Nombre del comensal' }), { target: { value: 'Mica' } })

      fireEvent.click(screen.getByRole('button', { name: 'Agregar' }))

      await vi.waitFor(() => expect(screen.getByRole('button', { name: '+ Agregar' })).toHaveFocus())
    })

    it('el error de agregar o borrar un comensal se anuncia como alerta', async () => {
      agregarComensal.mockRejectedValueOnce(new Error('Ya existe Mica'))
      abrir()
      fireEvent.click(screen.getByRole('button', { name: '+ Agregar' }))
      fireEvent.change(screen.getByRole('textbox', { name: 'Nombre del comensal' }), { target: { value: 'Mica' } })

      fireEvent.click(screen.getByRole('button', { name: 'Agregar' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('Ya existe Mica')
    })

    it('con el campo del nombre abierto no tiene violaciones de accesibilidad (axe)', async () => {
      const { container } = abrir()
      fireEvent.click(screen.getByRole('button', { name: '+ Agregar' }))

      expect(await axe(container)).toHaveNoViolations()
    })
  })

  describe('comensales', () => {
    it('solo se pueden borrar los que creé yo, con confirmación', async () => {
      borrarComensal.mockResolvedValue(undefined)
      abrir()

      expect(screen.queryByRole('button', { name: 'Borrar a Luis' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Borrar a Coty' })).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Borrar a Sol' }))
      expect(screen.getByText('¿Borrar Sol?')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
      expect(screen.queryByText('¿Borrar Sol?')).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Borrar a Sol' }))
      fireEvent.click(screen.getByRole('button', { name: 'Confirmar borrado de Sol' }))
      await vi.waitFor(() => expect(borrarComensal).toHaveBeenCalledWith('c-sol'))
      await vi.waitFor(() => expect(screen.queryByText('¿Borrar Sol?')).not.toBeInTheDocument())
    })

    it('si borrar falla muestra el error y deja la confirmación', async () => {
      borrarComensal.mockRejectedValueOnce(new Error('Tiene platos etiquetados')).mockRejectedValueOnce('raro')
      abrir()

      fireEvent.click(screen.getByRole('button', { name: 'Borrar a Sol' }))
      fireEvent.click(screen.getByRole('button', { name: 'Confirmar borrado de Sol' }))
      expect(await screen.findByText('Tiene platos etiquetados')).toBeInTheDocument()
      expect(screen.getByText('¿Borrar Sol?')).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Confirmar borrado de Sol' }))
      expect(await screen.findByText('Error al borrar el comensal')).toBeInTheDocument()
    })

    it('mientras borra no deja confirmar de nuevo', async () => {
      let terminar: () => void = () => {}
      borrarComensal.mockReturnValueOnce(new Promise<void>((r) => { terminar = r }))
      abrir()

      fireEvent.click(screen.getByRole('button', { name: 'Borrar a Sol' }))
      fireEvent.click(screen.getByRole('button', { name: 'Confirmar borrado de Sol' }))
      expect(screen.getByRole('button', { name: 'Confirmar borrado de Sol' })).toBeDisabled()
      await act(async () => { terminar() })
      expect(borrarComensal).toHaveBeenCalledTimes(1)
    })

    it('agrega un comensal con el botón o con Enter; vacío no se puede', async () => {
      agregarComensal.mockResolvedValue(undefined)
      abrir()

      fireEvent.click(screen.getByRole('button', { name: '+ Agregar' }))
      expect(screen.getByRole('button', { name: 'Agregar' })).toBeDisabled()
      fireEvent.keyDown(screen.getByPlaceholderText('Nombre'), { key: 'Enter' })
      expect(agregarComensal).not.toHaveBeenCalled()

      fireEvent.change(screen.getByPlaceholderText('Nombre'), { target: { value: '  Mica  ' } })
      fireEvent.keyDown(screen.getByPlaceholderText('Nombre'), { key: 'a' })
      fireEvent.keyDown(screen.getByPlaceholderText('Nombre'), { key: 'Enter' })
      await vi.waitFor(() => expect(agregarComensal).toHaveBeenCalledWith('Mica'))
      await vi.waitFor(() => expect(screen.queryByPlaceholderText('Nombre')).not.toBeInTheDocument())

      fireEvent.click(screen.getByRole('button', { name: '+ Agregar' }))
      fireEvent.change(screen.getByPlaceholderText('Nombre'), { target: { value: 'Juan' } })
      fireEvent.click(screen.getByRole('button', { name: 'Agregar' }))
      await vi.waitFor(() => expect(agregarComensal).toHaveBeenCalledWith('Juan'))
    })

    it('si agregar falla muestra el error; "Cancelar" lo borra y cierra el campo', async () => {
      agregarComensal.mockRejectedValueOnce(new Error('Ya existe Mica')).mockRejectedValueOnce('raro')
      abrir()
      fireEvent.click(screen.getByRole('button', { name: '+ Agregar' }))
      fireEvent.change(screen.getByPlaceholderText('Nombre'), { target: { value: 'Mica' } })

      fireEvent.click(screen.getByRole('button', { name: 'Agregar' }))
      expect(await screen.findByText('Ya existe Mica')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Agregar' }))
      expect(await screen.findByText('Error al agregar el comensal')).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
      expect(screen.queryByText('Error al agregar el comensal')).not.toBeInTheDocument()
      expect(screen.queryByPlaceholderText('Nombre')).not.toBeInTheDocument()
    })

    it('mientras agrega no deja agregar otra vez', async () => {
      let terminar: () => void = () => {}
      agregarComensal.mockReturnValueOnce(new Promise<void>((r) => { terminar = r }))
      abrir()
      fireEvent.click(screen.getByRole('button', { name: '+ Agregar' }))
      fireEvent.change(screen.getByPlaceholderText('Nombre'), { target: { value: 'Mica' } })

      fireEvent.click(screen.getByRole('button', { name: 'Agregar' }))
      fireEvent.keyDown(screen.getByPlaceholderText('Nombre'), { key: 'Enter' })
      expect(agregarComensal).toHaveBeenCalledTimes(1)
      await act(async () => { terminar() })
    })
  })

  describe('para armar el mensaje (?destino=mensaje)', () => {
    it('cuenta los platos sin etiquetar y sigue al mensaje por consumo', () => {
      abrir('/etiquetar?destino=mensaje')

      expect(screen.getByText(/Etiquetá quién pidió cada plato para armar el mensaje/)).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Armar mensaje · 1 sin etiquetar' }))
      expect(screen.getByText('destino /dividir/mensaje?modo=por_consumo')).toBeInTheDocument()
    })

    it('con todo etiquetado dice "Armar mensaje"; sin nada etiquetado lo avisa', () => {
      estado.items = [item('pi-1', 'Milanesa', 1, 1500, [YO])]
      const { unmount } = abrir('/etiquetar?destino=mensaje')
      expect(screen.getByRole('button', { name: 'Armar mensaje' })).toBeInTheDocument()
      unmount()

      estado.items = [item('pi-1', 'Milanesa', 1, 1500)]
      abrir('/etiquetar?destino=mensaje')
      expect(screen.getByText('Todavía no etiquetaste ningún plato.')).toBeInTheDocument()
    })
  })

  describe('estructura de la pantalla (accesibilidad)', () => {
    it('el título es el <h1> y los platos y los comensales van dentro del <main>', () => {
      abrir()

      expect(screen.getByRole('heading', { level: 1, name: 'Etiquetar pedidos' })).toBeInTheDocument()
      const principal = screen.getByRole('main')
      expect(principal).toContainElement(tarjeta('Milanesa'))
      expect(principal).not.toContainElement(screen.getByRole('heading', { level: 1 }))
    })

    it('también mientras carga', () => {
      estado.loading = true

      abrir()

      expect(screen.getByRole('main')).toBeInTheDocument()
    })

    it('no tiene violaciones de accesibilidad (axe)', async () => {
      const { container } = abrir()

      expect(await axe(container)).toHaveNoViolations()
    })
  })
})
