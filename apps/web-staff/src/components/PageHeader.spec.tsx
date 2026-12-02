import { fireEvent, render, screen } from '@testing-library/react'
import { PageHeader } from './PageHeader'

// B-117: en un celular el encabezado (logo, separador, ícono, título, "Actualizar" y el usuario) no entraba y se cortaba

vi.mock('@menyu/ui', () => ({ LogoMenYuOscuro: () => <span>MenYU</span> }))

const celular = () =>
  vi.stubGlobal('matchMedia', (consulta: string) => ({
    matches: consulta === '(max-width: 640px)',
    media: consulta,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))

const encabezado = (alActualizar = vi.fn()) => (
  <PageHeader title="Pedidos" icon={<span>ícono</span>} onRefresh={alActualizar} userName="Ana Pérez" userRole="Mozo" userInitials="AP" />
)

afterEach(() => vi.unstubAllGlobals())

describe('PageHeader', () => {
  it('en una pantalla grande muestra el nombre del panel, "Actualizar" con su texto y el usuario', () => {
    render(encabezado())

    expect(screen.getByText('PANEL › MOZO')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Actualizar' })).toHaveTextContent('Actualizar')
    expect(screen.getByText('Ana Pérez')).toBeInTheDocument()
    expect(screen.getByText('ícono')).toBeInTheDocument()
  })

  it('en un celular deja solo lo que entra: marca, volver, título y "Actualizar" como botón de ícono', () => {
    celular()
    const alActualizar = vi.fn()
    render(encabezado(alActualizar))

    expect(screen.getByText('Pedidos')).toBeInTheDocument()
    expect(screen.queryByText('Ana Pérez')).not.toBeInTheDocument()
    expect(screen.queryByText('PANEL › MOZO')).not.toBeInTheDocument()
    expect(screen.queryByText('ícono')).not.toBeInTheDocument()
    const actualizar = screen.getByRole('button', { name: 'Actualizar' })
    expect(actualizar).not.toHaveTextContent('Actualizar')
    fireEvent.click(actualizar)
    expect(alActualizar).toHaveBeenCalledTimes(1)
  })
})
