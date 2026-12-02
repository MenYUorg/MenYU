import { useCarritoStore, type CartItem } from './carritoStore'
import { crearMenu, crearPlatoEnDescuento } from '../test/fixtures'

const BASE: Omit<CartItem, 'cartId'> = {
  itemMenuId: 'item-1',
  nombre: 'Hamburguesa',
  precioUnitario: 1500,
  cantidad: 1,
  modificaciones: [],
}

describe('carritoStore', () => {
  beforeEach(() => {
    useCarritoStore.getState().vaciar()
    localStorage.clear()
    sessionStorage.clear()
  })

  // B-113: el carrito de un local no puede aparecer en la mesa siguiente ni en otro restaurante
  it('se guarda en sessionStorage (muere con la pestaña) y no en localStorage', () => {
    useCarritoStore.getState().agregar(BASE)

    expect(JSON.parse(sessionStorage.getItem('menyu_carrito') ?? 'null').state.items).toHaveLength(1)
    expect(localStorage.getItem('menyu_carrito')).toBeNull()
  })

  // ── agregar ───────────────────────────────────────────────────────────────

  describe('agregar', () => {
    it('item nuevo queda en el carrito', () => {
      useCarritoStore.getState().agregar(BASE)
      expect(useCarritoStore.getState().items).toHaveLength(1)
    })

    it('asigna cartId único por entrada', () => {
      useCarritoStore.getState().agregar(BASE)
      useCarritoStore.getState().agregar({ ...BASE, nota: 'sin sal' })
      const [a, b] = useCarritoStore.getState().items
      expect(a.cartId).not.toBe(b.cartId)
    })

    it('mismo item + mismas mods + misma nota → suma cantidad (no duplica)', () => {
      useCarritoStore.getState().agregar(BASE)
      useCarritoStore.getState().agregar(BASE)
      expect(useCarritoStore.getState().items).toHaveLength(1)
      expect(useCarritoStore.getState().items[0].cantidad).toBe(2)
    })

    it('nota distinta → entrada separada', () => {
      useCarritoStore.getState().agregar(BASE)
      useCarritoStore.getState().agregar({ ...BASE, nota: 'sin sal' })
      expect(useCarritoStore.getState().items).toHaveLength(2)
    })

    it('modificaciones distintas → entrada separada', () => {
      useCarritoStore.getState().agregar(BASE)
      useCarritoStore.getState().agregar({
        ...BASE,
        modificaciones: [{ itemIngredienteId: 'ii-queso', accion: 'agregar', cantidad: 1 }],
      })
      expect(useCarritoStore.getState().items).toHaveLength(2)
    })

    it('al sumar, el precioUnitario se actualiza con el del nuevo agregado', () => {
      useCarritoStore.getState().agregar(BASE)
      useCarritoStore.getState().agregar({ ...BASE, precioUnitario: 1600 })
      expect(useCarritoStore.getState().items[0].precioUnitario).toBe(1600)
    })
  })

  // ── quitar ────────────────────────────────────────────────────────────────

  describe('quitar', () => {
    it('elimina el item con el cartId dado', () => {
      useCarritoStore.getState().agregar(BASE)
      const { cartId } = useCarritoStore.getState().items[0]
      useCarritoStore.getState().quitar(cartId)
      expect(useCarritoStore.getState().items).toHaveLength(0)
    })

    it('no afecta otros items del carrito', () => {
      useCarritoStore.getState().agregar(BASE)
      useCarritoStore.getState().agregar({ ...BASE, itemMenuId: 'item-2', nota: 'x' })
      const { cartId } = useCarritoStore.getState().items[0]
      useCarritoStore.getState().quitar(cartId)
      expect(useCarritoStore.getState().items).toHaveLength(1)
      expect(useCarritoStore.getState().items[0].itemMenuId).toBe('item-2')
    })
  })

  // ── cambiarCantidad ───────────────────────────────────────────────────────

  describe('cambiarCantidad', () => {
    it('actualiza la cantidad del item', () => {
      useCarritoStore.getState().agregar(BASE)
      const { cartId } = useCarritoStore.getState().items[0]
      useCarritoStore.getState().cambiarCantidad(cartId, 4)
      expect(useCarritoStore.getState().items[0].cantidad).toBe(4)
    })

    it('cantidad 0 → elimina el item del carrito', () => {
      useCarritoStore.getState().agregar(BASE)
      const { cartId } = useCarritoStore.getState().items[0]
      useCarritoStore.getState().cambiarCantidad(cartId, 0)
      expect(useCarritoStore.getState().items).toHaveLength(0)
    })
  })

  // ── vaciar ────────────────────────────────────────────────────────────────

  describe('vaciar', () => {
    it('deja el carrito vacío', () => {
      useCarritoStore.getState().agregar(BASE)
      useCarritoStore.getState().agregar({ ...BASE, nota: 'extra' })
      useCarritoStore.getState().vaciar()
      expect(useCarritoStore.getState().items).toHaveLength(0)
    })
  })

  // ── total ─────────────────────────────────────────────────────────────────

  describe('total', () => {
    it('carrito vacío → 0', () => {
      expect(useCarritoStore.getState().total()).toBe(0)
    })

    it('calcula precioUnitario × cantidad para cada item', () => {
      useCarritoStore.getState().agregar({ ...BASE, precioUnitario: 1500, cantidad: 2 })
      useCarritoStore.getState().agregar({ ...BASE, itemMenuId: 'item-2', nota: 'x', precioUnitario: 800, cantidad: 3 })
      // 1500×2 + 800×3 = 3000 + 2400 = 5400
      expect(useCarritoStore.getState().total()).toBe(5400)
    })
  })
  // ── repreciar y aviso de precios ──────────────────────────────────────────

  describe('repreciar', () => {
    // Hamburguesa a $1500 con un descuento que la deja en $1200.
    const MENU = crearMenu({
      categorias: [{
        id: 'cat-1',
        nombre: 'Principales',
        orden: 1,
        itemsDirectos: [crearPlatoEnDescuento({ id: 'item-1', nombre: 'Hamburguesa', precioBase: 1500, precioDescuento: 1200 })],
      }],
    })

    it('actualiza el precio de los platos que cambiaron y levanta el aviso', () => {
      useCarritoStore.getState().agregar(BASE)

      useCarritoStore.getState().repreciar(MENU)

      expect(useCarritoStore.getState().items[0].precioUnitario).toBe(1200)
      expect(useCarritoStore.getState().avisoPrecios).toBe(true)
    })

    it('el total del carrito sigue al nuevo precio', () => {
      useCarritoStore.getState().agregar({ ...BASE, cantidad: 2 })
      expect(useCarritoStore.getState().total()).toBe(3000)

      useCarritoStore.getState().repreciar(MENU)

      expect(useCarritoStore.getState().total()).toBe(2400)
    })

    it('si ningún precio cambió, no toca el carrito ni avisa', () => {
      useCarritoStore.getState().agregar({ ...BASE, precioUnitario: 1200 })
      const antes = useCarritoStore.getState().items

      useCarritoStore.getState().repreciar(MENU)

      expect(useCarritoStore.getState().items).toBe(antes)
      expect(useCarritoStore.getState().avisoPrecios).toBe(false)
    })

    it('con el carrito vacío no avisa', () => {
      useCarritoStore.getState().repreciar(MENU)

      expect(useCarritoStore.getState().avisoPrecios).toBe(false)
    })

    it('descartarAvisoPrecios baja el aviso y deja los precios nuevos', () => {
      useCarritoStore.getState().agregar(BASE)
      useCarritoStore.getState().repreciar(MENU)

      useCarritoStore.getState().descartarAvisoPrecios()

      expect(useCarritoStore.getState().avisoPrecios).toBe(false)
      expect(useCarritoStore.getState().items[0].precioUnitario).toBe(1200)
    })

    it('vaciar el carrito baja el aviso', () => {
      useCarritoStore.getState().agregar(BASE)
      useCarritoStore.getState().repreciar(MENU)

      useCarritoStore.getState().vaciar()

      expect(useCarritoStore.getState().avisoPrecios).toBe(false)
    })

    it('quitar un plato mantiene el aviso mientras queden platos, y lo baja con el último', () => {
      useCarritoStore.getState().agregar(BASE)
      useCarritoStore.getState().agregar({ ...BASE, itemMenuId: 'item-2', nota: 'x' })
      useCarritoStore.getState().repreciar(MENU)
      const [primero, segundo] = useCarritoStore.getState().items

      useCarritoStore.getState().quitar(segundo.cartId)
      expect(useCarritoStore.getState().avisoPrecios).toBe(true)

      useCarritoStore.getState().quitar(primero.cartId)
      expect(useCarritoStore.getState().avisoPrecios).toBe(false)
    })

    it('llevar a 0 la cantidad del último plato baja el aviso', () => {
      useCarritoStore.getState().agregar(BASE)
      useCarritoStore.getState().repreciar(MENU)
      const { cartId } = useCarritoStore.getState().items[0]

      useCarritoStore.getState().cambiarCantidad(cartId, 0)

      expect(useCarritoStore.getState().avisoPrecios).toBe(false)
    })

    it('cambiar la cantidad de un plato no baja el aviso', () => {
      useCarritoStore.getState().agregar(BASE)
      useCarritoStore.getState().repreciar(MENU)
      const { cartId } = useCarritoStore.getState().items[0]

      useCarritoStore.getState().cambiarCantidad(cartId, 3)

      expect(useCarritoStore.getState().avisoPrecios).toBe(true)
    })

    it('en el navegador se guardan los platos, no el aviso', () => {
      useCarritoStore.getState().agregar(BASE)
      useCarritoStore.getState().repreciar(MENU)

      const guardado = JSON.parse(sessionStorage.getItem('menyu_carrito') ?? '{}') as { state: Record<string, unknown> }

      expect(guardado.state).toHaveProperty('items')
      expect(guardado.state).not.toHaveProperty('avisoPrecios')
    })
  })
})
