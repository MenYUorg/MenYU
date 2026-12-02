import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { PedidoCliente } from '../../hooks/usePedidosCliente'
import { C as TEMA } from '../../theme'
import { TEXTO_DEL_ESTADO } from '../../utils/estadoDelPedido'
import { MisPedidosPage } from './MisPedidosPage'
import { axe } from '../../test/axe'

let estado: { pedidos: PedidoCliente[]; loading: boolean; error: string | null }

vi.mock('../../hooks/usePedidosCliente', () => ({ usePedidosCliente: () => estado }))

const pedido = (id: string, estadoPedido: PedidoCliente['estado'], hora: string): PedidoCliente => ({
  id,
  sesionId: 'ses-1',
  estado: estadoPedido,
  createdAt: `2026-10-18T${hora}:00`,
  items: [
    { id: `${id}-1`, cantidad: 2, item: { nombre: 'Milanesa' } },
    { id: `${id}-2`, cantidad: 1, item: { nombre: 'Agua' } },
  ],
})

/** El número de pedido de una tarjeta ("Pedido #ABCDEF": el texto propio es el código; el "#" y "Pedido" son hijos). */
const codigoDe = (id: string) => screen.getByText(id.slice(0, 6).toUpperCase())

function abrir() {
  return render(
    <MemoryRouter initialEntries={['/pedidos']}>
      <Routes>
        <Route path="/pedidos" element={<MisPedidosPage />} />
        <Route path="/menu" element={<p>pantalla del menú</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

/** La barra de progreso de una tarjeta: el ancho del relleno, o null si no tiene. */
const progreso = (id: string) => {
  const tarjeta = codigoDe(id).parentElement!.parentElement!
  const relleno = tarjeta.querySelector('div > div[style*="width:"]') as HTMLElement | null
  return relleno?.style.width ?? null
}

beforeEach(() => {
  estado = { pedidos: [], loading: false, error: null }
})

describe('MisPedidosPage', () => {
  it('mientras carga muestra el encabezado; "volver" lleva al menú', () => {
    estado.loading = true

    abrir()

    expect(screen.getByText('Mis pedidos')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Volver al menú' }))
    expect(screen.getByText('pantalla del menú')).toBeInTheDocument()
  })

  // B-133: el resumen se cortaba con "…" y no se podía ver qué se había pedido
  it('el resumen de los platos sigue en varias líneas: no se corta con "…"', () => {
    estado.pedidos = [{
      ...pedido('pedido-largo', 'pendiente', '20:37'),
      items: ['Milanesa Napo', 'Bowl de Quinoa', 'Empanada de Carne', 'Cerveza Artesanal'].map((nombre, i) => ({
        id: `pl-${i}`, cantidad: 1, item: { nombre },
      })),
    }]

    abrir()

    const resumen = screen.getByText('1× Milanesa Napo · 1× Bowl de Quinoa · 1× Empanada de Carne · 1× Cerveza Artesanal')
    expect(resumen).not.toHaveStyle({ whiteSpace: 'nowrap' })
    expect(resumen).not.toHaveStyle({ textOverflow: 'ellipsis' })
    expect(resumen).not.toHaveStyle({ overflow: 'hidden' })
  })

  it('si falla muestra el error y "Reintentar" recarga', () => {
    estado.error = 'No se pudieron cargar tus pedidos'
    const recargar = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload: recargar })

    abrir()

    expect(screen.getByText('No se pudieron cargar tus pedidos')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(recargar).toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  // B-18: lo que se cobra es la cantidad que dejó el mozo, y la pantalla la dice. Un plato modificado muestra la cantidad vieja
  // tachada y en gris, la nueva en negrita y el distintivo "Modificado"; uno cancelado, toda la línea tachada y en gris con el
  // distintivo "Cancelado", que es el MISMO de los estados del pedido.
  describe('un pedido que el mozo editó', () => {
    const editado = (cantidadEditada: number | null): PedidoCliente => ({
      id: 'ped-ed',
      sesionId: 'ses-1',
      estado: 'en_preparacion',
      createdAt: '2026-10-18T20:00:00',
      items: [
        { id: 'a', cantidad: 3, cantidadEditada, item: { nombre: 'Milanesa' } },
        { id: 'b', cantidad: 1, item: { nombre: 'Agua' } },
      ],
    })
    const tarjeta = () => codigoDe('ped-ed').parentElement!.parentElement!

    describe('un plato modificado (de 3 a 1)', () => {
      beforeEach(() => {
        estado.pedidos = [editado(1)]
        abrir()
      })

      it('la cantidad vieja va tachada y en gris', () => {
        const vieja = screen.getByText('3×')

        expect(vieja.tagName).toBe('S')
        expect(vieja).toHaveStyle({ textDecoration: 'line-through', color: TEMA.gray })
      })

      it('la nueva va en negrita, con el nombre del plato al lado', () => {
        const nueva = screen.getByText('1×', { selector: 'strong' })

        expect(nueva).toBeInTheDocument()
        expect(nueva.parentElement).toHaveTextContent('Milanesa')
      })

      it('lleva el distintivo "Modificado" en un tono ámbar', () => {
        const distintivo = screen.getByText('Modificado')

        expect(distintivo).toHaveStyle({ background: TEMA.amberSoft, color: TEMA.amberText })
      })

      it('el lector dice qué cambió: "antes 3, ahora 1× Milanesa" (la cantidad tachada no se lee suelta)', () => {
        expect(screen.getByText('3×')).toHaveAttribute('aria-hidden', 'true')
        expect(tarjeta()).toHaveTextContent('antes 3, ahora')
      })

      it('un plato que no cambió, en el mismo pedido, se ve como siempre: sin tachar y sin distintivo', () => {
        const agua = screen.getByText('1× Agua')

        expect(agua.closest('s')).toBeNull()
        expect(agua.parentElement).not.toHaveTextContent('Modificado')
      })

      it('no tiene violaciones de accesibilidad (axe)', async () => {
        expect(await axe(document.body)).toHaveNoViolations()
      })
    })

    describe('un plato cancelado (eran 3)', () => {
      beforeEach(() => {
        estado.pedidos = [editado(0)]
        abrir()
      })

      it('toda la línea va tachada y en gris, con la cantidad que se había pedido', () => {
        const linea = screen.getByText('3× Milanesa')

        expect(linea.tagName).toBe('S')
        expect(linea).toHaveStyle({ textDecoration: 'line-through', color: TEMA.gray })
      })

      it('lleva el distintivo "Cancelado", el MISMO componente que el de los estados del pedido', () => {
        const delPlato = screen.getByText('Cancelado')
        const delEstado = screen.getByText(TEXTO_DEL_ESTADO.en_preparacion)

        // Mismo componente = mismo aspecto, hasta el último estilo
        expect(delPlato.tagName).toBe(delEstado.tagName)
        expect(delPlato.style.cssText).toBe(delEstado.style.cssText)
      })

      it('no tiene violaciones de accesibilidad (axe)', async () => {
        expect(await axe(document.body)).toHaveNoViolations()
      })
    })

    it('el distintivo de "Modificado" es el mismo componente con otro tono: el resto del estilo no cambia', () => {
      estado.pedidos = [editado(1)]
      abrir()
      const modificado = screen.getByText('Modificado')
      const delEstado = screen.getByText(TEXTO_DEL_ESTADO.en_preparacion)

      expect(modificado).toHaveStyle({ fontSize: '11px', fontWeight: '600', borderRadius: '20px', padding: '3px 10px' })
      expect(modificado.style.fontFamily).toBe(delEstado.style.fontFamily)
    })

    it('un pedido sin editar no cambia: el resumen de una línea, sin tachados ni distintivos', () => {
      estado.pedidos = [editado(null)]

      abrir()

      expect(screen.getByText('3× Milanesa · 1× Agua')).toBeInTheDocument()
      expect(screen.queryByText('Modificado')).not.toBeInTheDocument()
      expect(screen.queryByText('Cancelado')).not.toBeInTheDocument()
    })
  })

  it('sin pedidos invita a ver el menú', () => {
    abrir()

    expect(screen.getByText('Todavía no hiciste ningún pedido')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Ver el menú' }))
    expect(screen.getByText('pantalla del menú')).toBeInTheDocument()
  })

  it('lista los pedidos del más reciente al más viejo con estado, hora, resumen y progreso', () => {
    estado.pedidos = [
      pedido('aaaaaa-pend', 'pendiente', '20:00'),
      pedido('bbbbbb-prep', 'en_preparacion', '20:30'),
      pedido('cccccc-list', 'listo', '21:00'),
      pedido('dddddd-entr', 'entregado', '19:00'),
      pedido('eeeeee-anul', 'anulado', '18:00'),
    ]

    abrir()

    expect(screen.getAllByText(/^[A-Z]{6}$/).map((e) => e.textContent)).toEqual(['Pedido #CCCCCC', 'Pedido #BBBBBB', 'Pedido #AAAAAA', 'Pedido #DDDDDD', 'Pedido #EEEEEE'])
    expect(screen.getByText('Enviado a cocina')).toBeInTheDocument()
    expect(screen.getByText('En preparación')).toBeInTheDocument()
    expect(screen.getByText('Listo para servir')).toBeInTheDocument()
    expect(screen.getByText('Entregado')).toBeInTheDocument()
    expect(screen.getByText('Cancelado')).toBeInTheDocument()
    // `toLocaleTimeString` separa "p. m." con un espacio fino (U+202F) según el ICU de la máquina. Testing Library
    // normaliza el texto del DOM pero no el del matcher, así que comparar el string pelado falla en Windows y pasa en
    // el CI. Se normalizan los dos lados.
    const hora = new Date('2026-10-18T20:00:00').toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })
    const sinEspaciosRaros = (texto: string) => texto.replace(/\s+/g, ' ')
    expect(screen.getByText((contenido) => sinEspaciosRaros(contenido) === sinEspaciosRaros(`Enviado a las ${hora}`))).toBeInTheDocument()
    expect(screen.getAllByText('2× Milanesa · 1× Agua')).toHaveLength(5)
    expect(progreso('aaaaaa-pend')).toBe('25%')
    expect(progreso('bbbbbb-prep')).toBe('60%')
    expect(progreso('cccccc-list')).toBe('100%')
    expect(progreso('dddddd-entr')).toBeNull()
    expect(progreso('eeeeee-anul')).toBeNull()
  })

  describe('estructura de la pantalla (accesibilidad)', () => {
    it('el título es el <h1> y el contenido va dentro del <main>: cargando, con error, vacío y con pedidos', () => {
      estado.loading = true
      let pantalla = abrir()
      expect(screen.getByRole('heading', { level: 1, name: 'Mis pedidos' })).toBeInTheDocument()
      expect(screen.getByRole('main')).toBeInTheDocument()
      pantalla.unmount()

      estado = { pedidos: [], loading: false, error: 'No se pudieron cargar tus pedidos' }
      pantalla = abrir()
      expect(screen.getByRole('main')).toHaveTextContent('No se pudieron cargar tus pedidos')
      pantalla.unmount()

      estado = { pedidos: [], loading: false, error: null }
      pantalla = abrir()
      expect(screen.getByRole('main')).toBeInTheDocument()
      pantalla.unmount()

      estado = { pedidos: [pedido('aaaaaa-pend', 'pendiente', '20:00')], loading: false, error: null }
      abrir()
      expect(screen.getByRole('main')).toHaveTextContent('Milanesa')
    })

    it('el encabezado (con el <h1>) queda fuera del <main>', () => {
      abrir()

      expect(screen.getByRole('main')).not.toContainElement(screen.getByRole('heading', { level: 1 }))
    })

    it('no tiene violaciones de accesibilidad (axe)', async () => {
      estado.pedidos = [pedido('aaaaaa-pend', 'pendiente', '20:00'), pedido('bbbbbb-prep', 'en_preparacion', '20:30')]

      const { container } = abrir()

      expect(await axe(container)).toHaveNoViolations()
    })
  })

  describe('estado de cada pedido (accesibilidad)', () => {
    const TODOS = [
      pedido('aaaaaa-pend', 'pendiente', '20:00'),
      pedido('bbbbbb-prep', 'en_preparacion', '20:10'),
      pedido('cccccc-list', 'listo', '20:20'),
      pedido('dddddd-entr', 'entregado', '20:30'),
      pedido('eeeeee-anul', 'anulado', '20:40'),
    ]

    it('cada estado tiene su propio texto: el que se ve y el que se escucha es el mismo', () => {
      estado.pedidos = TODOS

      abrir()

      const textoDeLaTarjeta = (id: string) => codigoDe(id).nextElementSibling
      expect(textoDeLaTarjeta('aaaaaa-pend')).toHaveTextContent('Enviado a cocina')
      expect(textoDeLaTarjeta('bbbbbb-prep')).toHaveTextContent('En preparación')
      expect(textoDeLaTarjeta('cccccc-list')).toHaveTextContent('Listo para servir')
      expect(textoDeLaTarjeta('dddddd-entr')).toHaveTextContent('Entregado')
      expect(textoDeLaTarjeta('eeeeee-anul')).toHaveTextContent('Cancelado')
    })

    it('todos los distintivos tienen los mismos colores: el estado no depende del color', () => {
      estado.pedidos = TODOS

      abrir()

      const colores = TODOS.map((p) => {
        const distintivo = codigoDe(p.id).nextElementSibling as HTMLElement
        return `${distintivo.style.backgroundColor} / ${distintivo.style.color}`
      })
      expect(new Set(colores)).toEqual(new Set(['rgb(253, 229, 223) / rgb(184, 67, 44)']))
    })

    it('la barra de progreso es decorativa (oculta del lector) en los estados que la tienen', () => {
      estado.pedidos = TODOS

      abrir()

      for (const id of ['aaaaaa-pend', 'bbbbbb-prep', 'cccccc-list']) {
        const tarjeta = codigoDe(id).parentElement!.parentElement!
        const barra = tarjeta.querySelector('div > div[style*="width:"]')!.parentElement!
        expect(barra).toHaveAttribute('aria-hidden', 'true')
      }
    })

    it('el número se lee "Pedido ABCDEF": "Pedido" solo para el lector y el "#" solo para la vista', () => {
      estado.pedidos = [pedido('abcdef-123', 'pendiente', '20:00')]

      abrir()

      const codigo = codigoDe('abcdef-123')
      expect(codigo.querySelector('.sr-only')).toHaveTextContent('Pedido')
      expect(codigo.querySelector('[aria-hidden="true"]')).toHaveTextContent('#')
      expect(codigo).toHaveTextContent('Pedido #ABCDEF')
    })
  })
})
