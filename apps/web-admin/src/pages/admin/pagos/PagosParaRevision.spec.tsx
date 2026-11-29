import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { PagoParaRevision } from '@menyu/types'
import { api, ApiError } from '../../../services/api'
import { PagosParaRevision } from './PagosParaRevision'
import { TEXTOS_DE_REVISION, textoDeRevision } from './motivosDeRevision'

vi.mock('../../../services/api', async () => ({
  ...(await vi.importActual<typeof import('../../../services/api')>('../../../services/api')),
  api: { pagos: { paraRevision: vi.fn() } },
}))

const paraRevision = vi.mocked(api.pagos.paraRevision)

const pago = (cambios: Partial<PagoParaRevision>): PagoParaRevision => ({
  pagoId: 'p-1',
  sesionId: 's-1',
  mesaNumero: '4',
  monto: 12500,
  metodo: 'mercadopago',
  estado: 'cancelado',
  motivo: 'aprobado-sobre-cancelado',
  referenciaExterna: '987654',
  fechaCobro: null,
  creadoEn: '2026-11-20T15:30:00.000Z',
  ...cambios,
})

async function abrir(restauranteId = 'rest-1') {
  const vista = render(<PagosParaRevision restauranteId={restauranteId} />)
  await act(async () => {})
  return vista
}

const encabezado = () => screen.getByRole('button', { name: /Para revisar/ })

beforeEach(() => {
  vi.resetAllMocks()
})

describe('PagosParaRevision', () => {
  it('sin pagos para revisar no muestra nada', async () => {
    paraRevision.mockResolvedValue([])

    const { container } = await abrir()

    expect(paraRevision).toHaveBeenCalledWith('rest-1')
    expect(container).toBeEmptyDOMElement()
  })

  it('con pagos muestra el contador, plegada, y al abrir las filas', async () => {
    paraRevision.mockResolvedValue([pago({}), pago({ pagoId: 'p-2', mesaNumero: '7', motivo: 'aprobado-sin-turno', estado: 'aprobado' })])

    await abrir()

    expect(encabezado()).toHaveTextContent('Para revisar (2)')
    expect(encabezado()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('list')).not.toBeInTheDocument()

    fireEvent.click(encabezado())

    expect(encabezado()).toHaveAttribute('aria-expanded', 'true')
    expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(2)
  })

  it('cada fila muestra mesa, monto, fecha, número de Mercado Pago, qué pasó y qué hacer', async () => {
    paraRevision.mockResolvedValue([pago({})])
    await abrir()

    fireEvent.click(encabezado())

    const fila = screen.getByRole('listitem')
    expect(fila).toHaveTextContent('Mesa 4')
    expect(fila).toHaveTextContent(/12\.500/)
    expect(fila).toHaveTextContent('Pago de Mercado Pago n.º 987654')
    expect(fila).toHaveTextContent('Cobrado sobre un pago cancelado')
    expect(fila).toHaveTextContent(TEXTOS_DE_REVISION['aprobado-sobre-cancelado'].que)
    expect(fila).toHaveTextContent('Qué hacer: Devolvé la plata desde Mercado Pago (reembolso)')
  })

  it('cada motivo dice lo que hace el código: cobro doble posible con la mesa cerrada, nada que devolver sin turno', () => {
    expect(textoDeRevision('aprobado-sobre-sesion-cerrada').que).toMatch(/Puede ser un cobro doble/)
    expect(textoDeRevision('aprobado-sobre-sesion-cerrada').que).toMatch(/cierra a mano sin cobrarla entera/)
    expect(textoDeRevision('aprobado-sobre-sesion-cerrada').hacer).toMatch(/Revisá si esa mesa ya se pagó/)
    expect(textoDeRevision('aprobado-sin-turno').que).toMatch(/no figura en el resumen de ningún turno/)
    expect(textoDeRevision('aprobado-sin-turno').hacer).toMatch(/No hay nada que devolver/)
  })

  it('un motivo desconocido o ausente tiene un texto genérico, sin romper', async () => {
    paraRevision.mockResolvedValue([pago({ motivo: 'motivo-nuevo' }), pago({ pagoId: 'p-2', motivo: null, referenciaExterna: null })])
    await abrir()

    fireEvent.click(encabezado())

    expect(screen.getAllByText('Marcado para revisión')).toHaveLength(2)
    expect(screen.getByText('Sin número de pago de Mercado Pago')).toBeInTheDocument()
  })

  it('si no se pueden leer avisa y permite reintentar', async () => {
    paraRevision.mockRejectedValueOnce(new ApiError(500, 'boom'))
    await abrir()

    expect(screen.getByRole('alert')).toHaveTextContent('No se pudieron leer los pagos para revisar')

    paraRevision.mockResolvedValue([pago({})])
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Reintentar' })) })

    expect(encabezado()).toHaveTextContent('Para revisar (1)')
  })

  it('al cambiar de restaurante no muestra lo del anterior y vuelve a leer', async () => {
    paraRevision.mockResolvedValueOnce([pago({})])
    const { rerender } = await abrir('rest-1')
    expect(encabezado()).toBeInTheDocument()

    paraRevision.mockResolvedValueOnce([])
    rerender(<PagosParaRevision restauranteId="rest-2" />)
    await act(async () => {})

    expect(paraRevision).toHaveBeenLastCalledWith('rest-2')
    expect(screen.queryByRole('button', { name: /Para revisar/ })).not.toBeInTheDocument()
  })
})
