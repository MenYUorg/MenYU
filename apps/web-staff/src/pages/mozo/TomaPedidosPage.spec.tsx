import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { api } from '../../services/api'
import { useCajasStore } from '../../store/cajasStore'
import type { MenuIngrediente, MenuItem, MenuResponse } from '../../services/api'
import { perfilDeJefeSalon, perfilDePrueba, membresiaDeRestaurante, reiniciarSesionDePrueba } from '../../test/authClient'
import { montarContexto, reiniciarContexto } from '../../test/contexto'
import { TomaPedidosPage } from './TomaPedidosPage'

const MARTA = perfilDePrueba({
  nombre: 'Marta Mozo',
  email: 'marta@menyu.com',
  membresias: [membresiaDeRestaurante('MOZO', 'rest-1')],
})

vi.mock('@menyu/auth-client', async () => (await import('../../test/authClient')).moduloSimulado())

vi.mock('../../services/api', () => ({
  api: {
    mesas: { getAll: vi.fn() },
    sesiones: { abrir: vi.fn(), getActiva: vi.fn() },
    menu: { getByRestaurante: vi.fn() },
    pedidos: { crear: vi.fn() },
    cajas: { abiertas: vi.fn() },
  },
}))

const cajasApi = vi.mocked(api.cajas.abiertas)

// ── Datos de prueba ──────────────────────────────────────────────────────────

// Queso extra a $150 (se cobra a precio normal, aunque el plato tenga descuento).
const queso: MenuIngrediente = {
  id: 'ii-queso',
  ingredienteId: 'ing-queso',
  ingrediente: { id: 'ing-queso', nombre: 'Queso extra', esAlergeno: false },
  esRemovible: false,
  esAgregable: true,
  precioExtra: 150,
  cantidadMin: 0,
  cantidadMax: 3,
}

function plato(parcial: Partial<MenuItem>): MenuItem {
  return {
    id: 'plato',
    nombre: 'Plato',
    descripcion: null,
    precioBase: 1000,
    precioDescuento: null,
    porcentajeDescuento: null,
    precioVigente: 1000,
    imagenUrl: null,
    disponible: true,
    ingredientes: [queso],
    ...parcial,
  }
}

// Hamburguesa: $1000 con 20% de descuento ($800). Milanesa: $1000 sin descuento.
const hamburguesa = plato({ id: 'hamb', nombre: 'Hamburguesa', precioDescuento: 800, porcentajeDescuento: 20, precioVigente: 800 })
const milanesa = plato({ id: 'mila', nombre: 'Milanesa' })

const MENU: MenuResponse = {
  categorias: [{ id: 'cat-1', nombre: 'Principales', orden: 1, itemsDirectos: [hamburguesa, milanesa] }],
  recomendados: [hamburguesa],
  restaurante: { id: 'rest-1', nombre: 'La Parrilla', nombreSeccionRecomendados: 'RECOMENDADOS' },
}

// ── Ayudas ───────────────────────────────────────────────────────────────────

beforeEach(() => {
  reiniciarSesionDePrueba()
  reiniciarContexto()
  montarContexto(MARTA)
  useCajasStore.setState({ restauranteId: null, cajas: null })
  cajasApi.mockResolvedValue({ cajas: [] })
})


/** Abre la mesa 5 (por la URL, como hace el botón "Tomar pedido" de Mesas) y espera a que cargue el menú. */
async function abrirMenuDeLaMesa(menu: MenuResponse = MENU) {
  vi.mocked(api.mesas.getAll).mockResolvedValue([])
  vi.mocked(api.sesiones.abrir).mockResolvedValue({
    sesionId: 'sesion-1',
    mesaId: 'mesa-1',
    restauranteId: 'rest-1',
    codigoSesion: '042',
    numeroMesa: '5',
    esNueva: true,
  })
  vi.mocked(api.menu.getByRestaurante).mockResolvedValue(menu)

  render(
    <MemoryRouter initialEntries={['/mozo/tomar-pedido?mesaId=mesa-1']}>
      <TomaPedidosPage />
    </MemoryRouter>,
  )
  await screen.findAllByRole('button', { name: 'Agregar Milanesa' })
}

/** Todas las filas donde aparece el plato (la fila es el padre de su botón +). */
const filasDe = (nombre: string) =>
  screen.getAllByRole('button', { name: `Agregar ${nombre}` }).map((boton) => boton.parentElement as HTMLElement)

/** La última fila del plato: la de su categoría (la de recomendados, si la tiene, va antes). */
const filaDe = (nombre: string) => {
  const filas = filasDe(nombre)
  return filas[filas.length - 1]
}

const abrirPlato = (nombre: string) => fireEvent.click(within(filaDe(nombre)).getByRole('button', { name: `Agregar ${nombre}` }))

const botonAgregarALaComanda = () => screen.getByRole('button', { name: /Agregar a la comanda/ })
const modal = () => botonAgregarALaComanda().parentElement as HTMLElement

/** Sube en 1 la cantidad del extra "Queso extra" en el modal. */
const sumarQueso = () => {
  const filaQueso = within(modal()).getByText(/Queso extra/).parentElement as HTMLElement
  fireEvent.click(within(filaQueso).getAllByRole('button')[1])
}

/** Sube en 1 la cantidad de platos del modal (el número está entre los botones − y +). */
const sumarCantidad = () => {
  const selector = within(modal()).getByText('1').parentElement as HTMLElement
  fireEvent.click(within(selector).getAllByRole('button')[1])
}

describe('TomaPedidosPage (mozo)', () => {
  describe('filas del menú', () => {
    it('un plato en descuento muestra el círculo con el porcentaje y el precio original tachado', async () => {
      await abrirMenuDeLaMesa()

      // Aparece en recomendados y en su categoría: las dos filas muestran el descuento.
      const filas = filasDe('Hamburguesa')
      expect(filas).toHaveLength(2)
      for (const fila of filas) {
        expect(within(fila).getByRole('img', { name: '20% de descuento' })).toHaveTextContent('-20%')
        expect(fila.querySelector('s')).toHaveTextContent('$1000.00')
        expect(within(fila).getByText('$800.00')).toBeInTheDocument()
      }
    })

    it('un plato sin descuento se ve como antes: solo el precio, sin círculo ni tachado', async () => {
      await abrirMenuDeLaMesa()
      const fila = filaDe('Milanesa')

      expect(within(fila).getByText('$1000.00')).toBeInTheDocument()
      expect(within(fila).queryByRole('img', { name: /de descuento/ })).not.toBeInTheDocument()
      expect(fila.querySelector('s')).toBeNull()
    })

    it('con una API sin descuentos (respuesta vieja) los platos se ven a su precio base', async () => {
      const sinCamposDeDescuento = (item: MenuItem): MenuItem => {
        const vieja = { ...item }
        delete vieja.precioDescuento
        delete vieja.porcentajeDescuento
        delete vieja.precioVigente
        return vieja
      }
      await abrirMenuDeLaMesa({
        ...MENU,
        categorias: [{ ...MENU.categorias[0], itemsDirectos: MENU.categorias[0].itemsDirectos.map(sinCamposDeDescuento) }],
        recomendados: [],
      })

      const fila = filaDe('Hamburguesa')
      expect(within(fila).getByText('$1000.00')).toBeInTheDocument()
      expect(fila.querySelector('s')).toBeNull()

      abrirPlato('Hamburguesa')
      expect(botonAgregarALaComanda()).toHaveTextContent('$1000.00')
    })
  })

  describe('modal del plato', () => {
    it('un plato en descuento muestra el círculo y los dos precios junto al nombre', async () => {
      await abrirMenuDeLaMesa()

      abrirPlato('Hamburguesa')

      const ventana = within(modal())
      expect(ventana.getByRole('heading', { name: 'Hamburguesa' })).toBeInTheDocument()
      expect(ventana.getByRole('img', { name: '20% de descuento' })).toBeInTheDocument()
      expect(modal().querySelector('s')).toHaveTextContent('$1000.00')
      expect(modal()).toHaveTextContent('Antes $1000.00, ahora $800.00')
    })

    it('un plato sin descuento no muestra círculo ni precio tachado', async () => {
      await abrirMenuDeLaMesa()

      abrirPlato('Milanesa')

      expect(within(modal()).queryByRole('img', { name: /de descuento/ })).not.toBeInTheDocument()
      expect(modal().querySelector('s')).toBeNull()
    })

    it('el botón parte del precio con descuento', async () => {
      await abrirMenuDeLaMesa()

      abrirPlato('Hamburguesa')

      expect(botonAgregarALaComanda()).toHaveTextContent('Agregar a la comanda — $800.00')
    })

    it('los extras se suman a precio normal, sin descuento', async () => {
      await abrirMenuDeLaMesa()
      abrirPlato('Hamburguesa')

      sumarQueso()

      expect(botonAgregarALaComanda()).toHaveTextContent('$950.00') // 800 + 150
    })

    it('la cantidad multiplica el precio con descuento más los extras', async () => {
      await abrirMenuDeLaMesa()
      abrirPlato('Hamburguesa')

      sumarCantidad() // 2 platos, antes de tocar los extras para que el "1" sea único
      sumarQueso()

      expect(botonAgregarALaComanda()).toHaveTextContent('$1900.00') // (800 + 150) × 2
    })

    it('un plato sin descuento parte del precio base y suma los extras', async () => {
      await abrirMenuDeLaMesa()
      abrirPlato('Milanesa')
      expect(botonAgregarALaComanda()).toHaveTextContent('$1000.00')

      sumarQueso()

      expect(botonAgregarALaComanda()).toHaveTextContent('$1150.00')
    })
  })

  // B-143: un plato con descuento y sin categoría aparece en la carta del comensal (en "Descuentos") pero el mozo no lo veía
  describe('descuentos', () => {
    const cerveza = plato({ id: 'cerv', nombre: 'Cerveza Artesanal', precioBase: 2600, precioDescuento: 1950, porcentajeDescuento: 25, precioVigente: 1950, ingredientes: [] })
    const MENU_CON_DESCUENTOS: MenuResponse = { ...MENU, descuentos: [cerveza] }

    it('un plato con descuento sin categoría se ofrece en una sección "Descuentos"', async () => {
      await abrirMenuDeLaMesa(MENU_CON_DESCUENTOS)

      expect(screen.getByRole('button', { name: 'Agregar Cerveza Artesanal' })).toBeInTheDocument()
      expect(screen.getByText('Descuentos')).toBeInTheDocument()
    })

    it('el chip "DESCUENTOS" deja solo esa sección', async () => {
      await abrirMenuDeLaMesa(MENU_CON_DESCUENTOS)

      fireEvent.click(screen.getByRole('button', { name: 'DESCUENTOS' }))

      expect(screen.getByRole('button', { name: 'Agregar Cerveza Artesanal' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Agregar Milanesa' })).not.toBeInTheDocument()
    })

    it('sin descuentos (o con una API vieja que no los manda) no hay chip ni sección', async () => {
      await abrirMenuDeLaMesa()

      expect(screen.queryByRole('button', { name: 'DESCUENTOS' })).not.toBeInTheDocument()
      expect(screen.queryByText('Descuentos')).not.toBeInTheDocument()
    })

    it('un plato agregado desde ahí se puede editar en la comanda (antes el toque no hacía nada)', async () => {
      await abrirMenuDeLaMesa(MENU_CON_DESCUENTOS)
      fireEvent.click(screen.getByRole('button', { name: 'Agregar Cerveza Artesanal' }))
      fireEvent.click(botonAgregarALaComanda())
      expect(await screen.findByText('Comanda · Mesa 5')).toBeInTheDocument()

      fireEvent.click(screen.getByText('Cerveza Artesanal'))

      expect(await screen.findByText('Mesa 5 · Nueva comanda')).toBeInTheDocument()
    })
  })

  // B-144: sin reintento, sin avisar que se pierde el pedido
  describe('el menú que no carga y la salida con platos en la comanda', () => {
    it('si el menú no carga lo dice y "Reintentar" lo vuelve a pedir', async () => {
      vi.mocked(api.mesas.getAll).mockResolvedValue([])
      vi.mocked(api.sesiones.abrir).mockResolvedValue({ sesionId: 'sesion-1', mesaId: 'mesa-1', restauranteId: 'rest-1', codigoSesion: '042', numeroMesa: '5', esNueva: true })
      vi.mocked(api.menu.getByRestaurante).mockRejectedValueOnce(new Error('caído'))
      render(
        <MemoryRouter initialEntries={['/mozo/tomar-pedido?mesaId=mesa-1']}>
          <TomaPedidosPage />
        </MemoryRouter>,
      )

      expect(await screen.findByText('No pudimos cargar el menú.')).toBeInTheDocument()
      expect(screen.queryByText('Sin ítems encontrados.')).not.toBeInTheDocument()

      vi.mocked(api.menu.getByRestaurante).mockResolvedValue(MENU)
      fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))

      expect(await screen.findAllByRole('button', { name: 'Agregar Milanesa' })).not.toHaveLength(0)
    })

    const atrasDelEncabezado = () => fireEvent.click(document.querySelector('.lucide-chevron-left')!.closest('button')!)

    async function conUnPlatoEnLaComanda() {
      await abrirMenuDeLaMesa()
      abrirPlato('Milanesa')
      fireEvent.click(botonAgregarALaComanda())
      await screen.findByText('Comanda · Mesa 5')
      atrasDelEncabezado() // de la comanda al menú
      await screen.findByText('Mesa 5 · Nueva comanda')
    }

    // La confirmación es un diálogo de la app (con el estilo de las demás), no el `window.confirm` del navegador
    const dialogo = () => screen.queryByRole('alertdialog', { name: '¿Salir de la comanda?' })

    it('con platos en la comanda, salir del menú pregunta; si se arrepiente, se queda con la comanda', async () => {
      await conUnPlatoEnLaComanda()
      const confirmarDelNavegador = vi.spyOn(window, 'confirm')

      atrasDelEncabezado()

      expect(dialogo()).toHaveAccessibleDescription(/se pierden los platos que cargaste/)
      expect(confirmarDelNavegador).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: 'Seguir pidiendo' }))
      expect(dialogo()).not.toBeInTheDocument()
      expect(screen.getByText('Mesa 5 · Nueva comanda')).toBeInTheDocument()
      // La comanda sigue con su plato: volver a salir vuelve a preguntar
      atrasDelEncabezado()
      expect(dialogo()).toBeInTheDocument()
      confirmarDelNavegador.mockRestore()
    })

    it('con platos en la comanda, si se confirma, sale y vacía la comanda', async () => {
      await conUnPlatoEnLaComanda()

      atrasDelEncabezado()
      fireEvent.click(screen.getByRole('button', { name: 'Sí, salir' }))

      expect(dialogo()).not.toBeInTheDocument()
      expect(screen.queryByText('Mesa 5 · Nueva comanda')).not.toBeInTheDocument()
    })

    it('Escape también se arrepiente', async () => {
      await conUnPlatoEnLaComanda()
      atrasDelEncabezado()

      fireEvent.keyDown(document, { key: 'Escape' })

      expect(dialogo()).not.toBeInTheDocument()
      expect(screen.getByText('Mesa 5 · Nueva comanda')).toBeInTheDocument()
    })

    it('sin platos en la comanda sale directo, sin preguntar', async () => {
      await abrirMenuDeLaMesa()

      atrasDelEncabezado()

      expect(dialogo()).not.toBeInTheDocument()
      expect(screen.queryByText('Mesa 5 · Nueva comanda')).not.toBeInTheDocument()
    })
  })

  describe('comanda', () => {
    it('la línea y el total usan el precio con descuento más los extras', async () => {
      await abrirMenuDeLaMesa()
      abrirPlato('Hamburguesa')
      sumarQueso()

      fireEvent.click(botonAgregarALaComanda())

      expect(await screen.findByText('Comanda · Mesa 5')).toBeInTheDocument()
      expect(screen.getAllByText('$950.00')).toHaveLength(2) // la línea de la hamburguesa y el total
      expect(screen.getByText('Hamburguesa')).toBeInTheDocument()
    })
  })

  describe('aviso de mesas filtradas', () => {
    const aviso = () => screen.queryByText('Con el turno abierto ves tus mesas y las que no tienen mozo asignado.')

    it('un MOZO con turno abierto lo ve', async () => {
      cajasApi.mockResolvedValue({ cajas: [{ cajaId: 'caja-1', nombre: 'Caja 1' }] })
      vi.mocked(api.mesas.getAll).mockResolvedValue([])
      render(<MemoryRouter initialEntries={['/mozo/tomar-pedido']}><TomaPedidosPage /></MemoryRouter>)

      expect(await screen.findByText('Con el turno abierto ves tus mesas y las que no tienen mozo asignado.')).toBeInTheDocument()
    })

    it('sin turno abierto no aparece', async () => {
      cajasApi.mockResolvedValue({ cajas: [] })
      vi.mocked(api.mesas.getAll).mockResolvedValue([])
      render(<MemoryRouter initialEntries={['/mozo/tomar-pedido']}><TomaPedidosPage /></MemoryRouter>)
      await vi.waitFor(() => expect(cajasApi).toHaveBeenCalled())
      await act(async () => {})

      expect(useCajasStore.getState().cajas).toEqual([])
      expect(aviso()).not.toBeInTheDocument()
    })

    it('un JEFE_SALON con turno abierto no lo ve', async () => {
      reiniciarContexto()
      montarContexto(perfilDeJefeSalon('rest-1'))
      cajasApi.mockResolvedValue({ cajas: [{ cajaId: 'caja-1', nombre: 'Caja 1' }] })
      vi.mocked(api.mesas.getAll).mockResolvedValue([])
      render(<MemoryRouter initialEntries={['/mozo/tomar-pedido']}><TomaPedidosPage /></MemoryRouter>)
      await vi.waitFor(() => expect(useCajasStore.getState().cajas).toHaveLength(1))
      await act(async () => {})

      expect(aviso()).not.toBeInTheDocument()
    })
  })
})
