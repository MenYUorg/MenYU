import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { api, ApiError } from '../../../services/api'
import { MercadoPagoPage } from './MercadoPagoPage'

let restauranteActual: string | null = 'rest-1'
let rolActual: 'OWNER' | 'GERENTE' | null = 'OWNER'

vi.mock('../../../store/contextStore', () => ({
  useContextStore: () => ({ selectedRestauranteId: restauranteActual }),
  useRolActual: () => rolActual,
}))
vi.mock('../../../services/api', async () => ({
  ...(await vi.importActual<typeof import('../../../services/api')>('../../../services/api')),
  api: { mercadoPago: { estado: vi.fn(), urlDeConexion: vi.fn() } },
}))

const mp = vi.mocked(api.mercadoPago)
const asignar = vi.fn()

async function abrir(busqueda = '') {
  render(
    <MemoryRouter initialEntries={[`/admin/mercado-pago${busqueda}`]}>
      <MercadoPagoPage />
    </MemoryRouter>,
  )
  await act(async () => {})
}

beforeEach(() => {
  vi.resetAllMocks()
  restauranteActual = 'rest-1'
  rolActual = 'OWNER'
  vi.stubGlobal('location', { ...window.location, assign: asignar })
})

afterEach(() => vi.unstubAllGlobals())

describe('MercadoPagoPage', () => {
  it('conectado: dice hasta cuándo vence y que se renueva sola, con el botón Reconectar', async () => {
    mp.estado.mockResolvedValue({ conectado: true, venceEn: '2027-05-23T12:00:00.000Z', desconectadoEn: null })

    await abrir()

    expect(mp.estado).toHaveBeenCalledWith('rest-1')
    expect(screen.getByText('Conectado')).toBeInTheDocument()
    expect(screen.getByText(/vence el 23 de mayo de 2027.*Se renueva sola/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reconectar Mercado Pago' })).toBeInTheDocument()
  })

  it('nunca conectó: lo dice y ofrece Conectar', async () => {
    mp.estado.mockResolvedValue({ conectado: false, venceEn: null, desconectadoEn: null })

    await abrir()

    expect(screen.getByText(/Todavía no conectaste Mercado Pago/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Conectar Mercado Pago' })).toBeInTheDocument()
  })

  it('se desconectó: dice desde cuándo y pide reconectar', async () => {
    mp.estado.mockResolvedValue({ conectado: false, venceEn: null, desconectadoEn: '2026-11-20T10:00:00.000Z' })

    await abrir()

    expect(screen.getByText(/Se desconectó el 20 de noviembre de 2026/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reconectar Mercado Pago' })).toBeInTheDocument()
  })

  it('el GERENTE ve el estado, sin botón, y el texto de que solo el dueño conecta', async () => {
    rolActual = 'GERENTE'
    mp.estado.mockResolvedValue({ conectado: false, venceEn: null, desconectadoEn: '2026-11-20T10:00:00.000Z' })

    await abrir()

    expect(screen.getByText(/Se desconectó el 20 de noviembre de 2026/)).toBeInTheDocument()
    expect(screen.getByText('Solo el dueño puede conectar o reconectar Mercado Pago.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Mercado Pago/ })).not.toBeInTheDocument()
  })

  it('el botón pide la URL de autorización y navega a ella', async () => {
    mp.estado.mockResolvedValue({ conectado: false, venceEn: null, desconectadoEn: null })
    mp.urlDeConexion.mockResolvedValue({ url: 'https://auth.mercadopago.com/authorization?state=x' })
    await abrir()

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Conectar Mercado Pago' })) })

    expect(mp.urlDeConexion).toHaveBeenCalledWith('rest-1')
    expect(asignar).toHaveBeenCalledWith('https://auth.mercadopago.com/authorization?state=x')
  })

  it('si no se puede pedir la URL avisa y deja volver a intentar', async () => {
    mp.estado.mockResolvedValue({ conectado: false, venceEn: null, desconectadoEn: null })
    mp.urlDeConexion.mockRejectedValue(new ApiError(500, 'boom'))
    await abrir()

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Conectar Mercado Pago' })) })

    expect(screen.getByRole('alert')).toHaveTextContent('No se pudo iniciar la conexión')
    expect(asignar).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Conectar Mercado Pago' })).toBeEnabled()
  })

  it('si no se puede leer el estado avisa y deja reintentar, sin botón de conectar', async () => {
    mp.estado.mockRejectedValueOnce(new ApiError(500, 'boom'))
    await abrir()

    expect(screen.getByRole('alert')).toHaveTextContent('No se pudo leer el estado')
    expect(screen.queryByRole('button', { name: /Conectar Mercado Pago/ })).not.toBeInTheDocument()

    mp.estado.mockResolvedValue({ conectado: true, venceEn: null, desconectadoEn: null })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Reintentar' })) })

    expect(screen.getByText('Conectado')).toBeInTheDocument()
  })

  it.each([
    ['?mp=conectado', 'Mercado Pago quedó conectado.'],
    ['?mp=error&motivo=cancelado', 'Cancelaste la conexión en Mercado Pago. No se cambió nada.'],
    ['?mp=error&motivo=fallo', 'No se pudo conectar Mercado Pago. Probá de nuevo.'],
    ['?mp=error&motivo=<script>', 'No se pudo conectar Mercado Pago. Probá de nuevo.'],
  ])('la vuelta %s muestra un aviso fijo', async (busqueda, texto) => {
    mp.estado.mockResolvedValue({ conectado: false, venceEn: null, desconectadoEn: null })

    await abrir(busqueda)

    expect(screen.getByRole('status')).toHaveTextContent(texto)
  })

  it('sin restaurante elegido no pide nada', async () => {
    restauranteActual = null

    await abrir()

    expect(mp.estado).not.toHaveBeenCalled()
    expect(screen.getByText(/Elegí un restaurante/)).toBeInTheDocument()
  })
})
