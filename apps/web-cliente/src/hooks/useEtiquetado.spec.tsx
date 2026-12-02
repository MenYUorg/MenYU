import { act, renderHook, waitFor } from '@testing-library/react'
import { api } from '../services/api'
import { useSessionStore } from '../store/sessionStore'
import { useEtiquetado } from './useEtiquetado'

// "Por consumo" y las etiquetas: B-124 y B-126 de docs/calidad/revision-bugs.

vi.mock('../services/api', () => ({
  api: {
    orders: { list: vi.fn() },
    comensales: {
      listar: vi.fn(),
      listarEtiquetasDeItem: vi.fn(),
      etiquetar: vi.fn(),
      desetiquetar: vi.fn(),
      crear: vi.fn(),
      borrarComensal: vi.fn(),
    },
  },
}))

const pedidos = vi.mocked(api.orders.list)
const comensalesApi = vi.mocked(api.comensales)

const ANA = { id: 'c-ana', sesionId: 'ses-1', nombre: 'Ana' }
const BETO = { id: 'c-beto', sesionId: 'ses-1', nombre: 'Beto' }
const linea = (id: string, nombre: string, cantidad: number, resto: object = {}) => ({
  id, cantidad, precioUnitario: 1000, item: { nombre }, ...resto,
})

beforeEach(() => {
  vi.clearAllMocks()
  useSessionStore.setState({ jwt: 'jwt-mesa' })
  pedidos.mockResolvedValue([
    { id: 'p1', estado: 'pendiente', items: [linea('i1', 'Milanesa', 3, { cantidadEditada: 1 }), linea('i2', 'Provoleta', 1, { cantidadEditada: 0 })] },
    { id: 'p2', estado: 'anulado', items: [linea('i3', 'Flan', 2)] },
    { id: 'p3', estado: 'entregado', items: [linea('i4', 'Agua', 2)] },
  ] as never)
  comensalesApi.listar.mockResolvedValue([ANA, BETO] as never)
  comensalesApi.listarEtiquetasDeItem.mockResolvedValue([])
  comensalesApi.etiquetar.mockResolvedValue(undefined as never)
  comensalesApi.desetiquetar.mockResolvedValue(undefined as never)
})

/** El hook, con el `loading` de cada dibujo: así se ve si en algún momento volvió a aparecer el spinner. */
function montar() {
  const historial: boolean[] = []
  const hook = renderHook(() => {
    const h = useEtiquetado('ses-1')
    historial.push(h.loading)
    return h
  })
  return { ...hook, historial }
}

describe('useEtiquetado', () => {
  // B-124: lo que el mozo canceló o bajó, y lo anulado, no es de nadie: no se etiqueta ni se reparte
  it('no trae los platos cancelados ni los pedidos anulados, y usa la cantidad que quedó', async () => {
    const { result } = montar()

    await waitFor(() => expect(result.current.loading).toBe(false))

    expect(result.current.items.map((i) => [i.nombre, i.cantidad])).toEqual([['Milanesa', 1], ['Agua', 2]])
    // y no pide las etiquetas de lo que no se muestra
    expect(comensalesApi.listarEtiquetasDeItem).toHaveBeenCalledTimes(2)
  })

  // B-126: cada toque recargaba toda la pantalla (un pedido por plato) y volvía arriba de todo
  it('etiquetar no recarga la pantalla: ni el spinner ni los pedidos, solo las etiquetas de ese plato', async () => {
    const { result, historial } = montar()
    await waitFor(() => expect(result.current.loading).toBe(false))
    pedidos.mockClear()
    comensalesApi.listarEtiquetasDeItem.mockClear()
    comensalesApi.listarEtiquetasDeItem.mockResolvedValue([{ comensal: ANA }] as never)
    const desde = historial.length

    await act(async () => { await result.current.etiquetar('i1', 'c-ana') })

    expect(historial.slice(desde)).not.toContain(true)
    expect(pedidos).not.toHaveBeenCalled()
    expect(comensalesApi.listarEtiquetasDeItem).toHaveBeenCalledTimes(1)
    expect(comensalesApi.listarEtiquetasDeItem).toHaveBeenCalledWith('jwt-mesa', 'ses-1', 'i1')
    expect(result.current.items.find((i) => i.pedidoItemId === 'i1')?.etiquetas).toEqual([ANA])
    expect(result.current.loading).toBe(false)
  })

  it('desetiquetar tampoco recarga: deja las etiquetas del plato como las devuelve el servidor', async () => {
    comensalesApi.listarEtiquetasDeItem.mockResolvedValue([{ comensal: ANA }] as never)
    const { result } = renderHook(() => useEtiquetado('ses-1'))
    await waitFor(() => expect(result.current.items[0]?.etiquetas).toEqual([ANA]))
    pedidos.mockClear()
    comensalesApi.listarEtiquetasDeItem.mockResolvedValue([])

    await act(async () => { await result.current.desetiquetar('i1', 'c-ana') })

    expect(pedidos).not.toHaveBeenCalled()
    expect(result.current.items.find((i) => i.pedidoItemId === 'i1')?.etiquetas).toEqual([])
  })

  it('si el servidor rechaza el toque, el error le llega a quien lo llamó y las etiquetas quedan como estaban', async () => {
    comensalesApi.etiquetar.mockRejectedValue(new Error('La sesión está congelada'))
    const { result } = renderHook(() => useEtiquetado('ses-1'))
    await waitFor(() => expect(result.current.loading).toBe(false))

    await expect(act(() => result.current.etiquetar('i1', 'c-ana'))).rejects.toThrow('La sesión está congelada')

    expect(result.current.items[0].etiquetas).toEqual([])
  })

  it('agregar un comensal vuelve a leer la lista', async () => {
    comensalesApi.crear.mockResolvedValue(undefined as never)
    const { result } = montar()
    await waitFor(() => expect(result.current.loading).toBe(false))

    await act(async () => { await result.current.agregarComensal('Caro') })

    expect(comensalesApi.listar).toHaveBeenCalledTimes(2)
    expect(result.current.loading).toBe(false)
  })
})
