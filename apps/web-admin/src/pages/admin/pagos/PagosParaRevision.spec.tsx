import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { PagoParaRevision } from '@menyu/types'
import { api, ApiError } from '../../../services/api'
import { PagosParaRevision } from './PagosParaRevision'
import { TEXTOS_DE_REVISION, textoDeRevision } from './motivosDeRevision'

vi.mock('../../../services/api', async () => ({
  ...(await vi.importActual<typeof import('../../../services/api')>('../../../services/api')),
  api: { pagos: { paraRevision: vi.fn(), resolverRevision: vi.fn() } },
}))

const paraRevision = vi.mocked(api.pagos.paraRevision)
const resolverRevision = vi.mocked(api.pagos.resolverRevision)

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
    expect(textoDeRevision('aprobado-de-mas').titulo).toBe('Cobrado de más')
    expect(textoDeRevision('aprobado-de-mas').hacer).toMatch(/reembolso parcial/)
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

  describe('marcar como resuelto', () => {
    const dos = () => [pago({}), pago({ pagoId: 'p-2', mesaNumero: '7', motivo: 'aprobado-sin-turno', estado: 'aprobado' })]
    const filaDe = (mesa: string) => screen.getByText(`Mesa ${mesa}`).closest('li') as HTMLElement
    const tocar = (elemento: HTMLElement) => act(async () => { fireEvent.click(elemento) })

    async function abrirResolviendo(mesa = '4') {
      paraRevision.mockResolvedValue(dos())
      await abrir()
      fireEvent.click(encabezado())
      await tocar(within(filaDe(mesa)).getByRole('button', { name: 'Marcar como resuelto' }))
      return filaDe(mesa)
    }

    it('abre un cuadro con la nota opcional y aclara que no mueve plata', async () => {
      const fila = await abrirResolviendo()

      expect(within(fila).getByLabelText('Nota (opcional)')).toBeInTheDocument()
      expect(within(fila).getByText(/no devuelve ni mueve plata/)).toBeInTheDocument()
      expect(within(fila).getByText('0/500')).toBeInTheDocument()
      expect(resolverRevision).not.toHaveBeenCalled()
    })

    it('con nota: la manda recortada, la fila sale, baja el contador y avisa', async () => {
      resolverRevision.mockResolvedValue({ ok: true })
      const fila = await abrirResolviendo()
      fireEvent.change(within(fila).getByLabelText('Nota (opcional)'), { target: { value: '  Devuelto desde MP  ' } })

      await tocar(within(fila).getByRole('button', { name: 'Confirmar' }))

      expect(resolverRevision).toHaveBeenCalledWith('p-1', 'rest-1', 'Devuelto desde MP')
      expect(screen.queryByText('Mesa 4')).not.toBeInTheDocument()
      expect(screen.getByText('Mesa 7')).toBeInTheDocument()
      expect(encabezado()).toHaveTextContent('Para revisar (1)')
      expect(screen.getByText('Pago marcado como resuelto.')).toBeInTheDocument()
    })

    it('sin nota: no manda el campo', async () => {
      resolverRevision.mockResolvedValue({ ok: true })
      const fila = await abrirResolviendo()

      await tocar(within(fila).getByRole('button', { name: 'Confirmar' }))

      expect(resolverRevision).toHaveBeenCalledWith('p-1', 'rest-1', undefined)
    })

    it('la nota no pasa de 500 caracteres y el contador la cuenta', async () => {
      const fila = await abrirResolviendo()
      const campo = within(fila).getByLabelText('Nota (opcional)')

      expect(campo).toHaveAttribute('maxlength', '500')
      fireEvent.change(campo, { target: { value: 'abc' } })

      expect(within(fila).getByText('3/500')).toBeInTheDocument()
    })

    it('mientras envía bloquea los botones: un doble clic manda un solo pedido', async () => {
      let resolver!: (v: { ok: boolean }) => void
      resolverRevision.mockReturnValue(new Promise((res) => { resolver = res }))
      const fila = await abrirResolviendo()
      const confirmar = within(fila).getByRole('button', { name: 'Confirmar' })

      await tocar(confirmar)
      await tocar(confirmar)

      expect(resolverRevision).toHaveBeenCalledTimes(1)
      expect(confirmar).toBeDisabled()
      expect(within(fila).getByRole('button', { name: 'Cancelar' })).toBeDisabled()
      await act(async () => resolver({ ok: true }))
    })

    it('Cancelar cierra el cuadro sin pedir nada y borra la nota', async () => {
      const fila = await abrirResolviendo()
      fireEvent.change(within(fila).getByLabelText('Nota (opcional)'), { target: { value: 'algo' } })

      await tocar(within(fila).getByRole('button', { name: 'Cancelar' }))

      expect(resolverRevision).not.toHaveBeenCalled()
      expect(within(fila).queryByLabelText('Nota (opcional)')).not.toBeInTheDocument()
      await tocar(within(fila).getByRole('button', { name: 'Marcar como resuelto' }))
      expect(within(fila).getByLabelText('Nota (opcional)')).toHaveValue('')
    })

    it('si falla el pedido avisa, deja la fila y permite reintentar', async () => {
      resolverRevision.mockRejectedValueOnce(new ApiError(500, 'boom'))
      const fila = await abrirResolviendo()

      await tocar(within(fila).getByRole('button', { name: 'Confirmar' }))

      expect(within(fila).getByRole('alert')).toHaveTextContent('No se pudo marcar como resuelto')
      expect(within(fila).getByRole('button', { name: 'Confirmar' })).toBeEnabled()
      expect(screen.getByText('Mesa 4')).toBeInTheDocument()
    })

    it('un 409 (ya estaba resuelto) vuelve a leer la lista y lo avisa', async () => {
      resolverRevision.mockRejectedValueOnce(new ApiError(409, 'Este pago ya estaba resuelto'))
      const fila = await abrirResolviendo()
      paraRevision.mockResolvedValue([pago({ pagoId: 'p-2', mesaNumero: '7' })])

      await tocar(within(fila).getByRole('button', { name: 'Confirmar' }))

      expect(paraRevision).toHaveBeenCalledTimes(2)
      expect(screen.queryByText('Mesa 4')).not.toBeInTheDocument()
      expect(screen.getByText('Este pago ya estaba resuelto. Se actualizó la lista.')).toBeInTheDocument()
    })

    it('al resolver el último, la sección desaparece y queda el aviso', async () => {
      paraRevision.mockResolvedValue([pago({})])
      resolverRevision.mockResolvedValue({ ok: true })
      await abrir()
      fireEvent.click(encabezado())
      await tocar(screen.getByRole('button', { name: 'Marcar como resuelto' }))

      await tocar(screen.getByRole('button', { name: 'Confirmar' }))

      expect(screen.queryByRole('button', { name: /Para revisar/ })).not.toBeInTheDocument()
      expect(screen.getByText('Pago marcado como resuelto.')).toBeInTheDocument()
    })
  })
})
