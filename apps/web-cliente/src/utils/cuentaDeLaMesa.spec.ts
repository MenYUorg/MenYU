import { describirModificaciones, filasDeLaCuenta, lineasQueSeCobran, subtotalDeLaCuenta } from './cuentaDeLaMesa'

// B-115 y B-124 de docs/calidad/revision-bugs: la cuenta de la mesa que ve el comensal.

const sinCebolla = { accion: 'quitar', cantidad: 1, itemIngrediente: { ingrediente: { nombre: 'Cebolla' } } }
const conQueso = { accion: 'agregar', cantidad: '1.000', itemIngrediente: { ingrediente: { nombre: 'Queso Extra' } } }
const linea = (id: string, nombre: string, cantidad: number, precio: number | string, resto: object = {}) => ({
  id,
  cantidad,
  precioUnitario: precio,
  item: { nombre },
  ...resto,
})

describe('describirModificaciones', () => {
  it('en palabras y en un orden fijo', () => {
    expect(describirModificaciones([conQueso, sinCebolla])).toBe('Con Queso Extra, 1 · Sin Cebolla')
  })

  it('un plato sin cambios no tiene texto', () => {
    expect(describirModificaciones([])).toBe('')
    expect(describirModificaciones(undefined)).toBe('')
  })

  it('si falta el nombre del ingrediente, dice igual qué se hizo', () => {
    expect(describirModificaciones([{ accion: 'quitar', cantidad: 1 }, { accion: 'agregar', cantidad: 2 }])).toBe('Con extra, 2 · Sin ingrediente')
  })
})

describe('lineasQueSeCobran', () => {
  it('saca los platos cancelados por el mozo y los pedidos anulados, y usa la cantidad que quedó', () => {
    const pedidos = [
      { estado: 'pendiente', items: [linea('a', 'Milanesa', 3, 1500, { cantidadEditada: 1 }), linea('b', 'Provoleta', 1, 2300, { cantidadEditada: 0 })] },
      { estado: 'anulado', items: [linea('c', 'Flan', 2, 900)] },
      { estado: 'entregado', items: [linea('d', 'Agua', 2, 500)] },
    ]

    const cobradas = lineasQueSeCobran(pedidos)

    expect(cobradas.map((l) => [l.item.nombre, l.cantidadVigente])).toEqual([['Milanesa', 1], ['Agua', 2]])
  })
})

describe('filasDeLaCuenta', () => {
  it('dos hamburguesas con modificaciones distintas no se mezclan: cada fila lleva su precio', () => {
    const pedidos = [{ items: [linea('a', 'Hamburguesa', 1, '1700.00', { mods: [conQueso] }), linea('b', 'Hamburguesa', 1, '1500.00')] }]

    const filas = filasDeLaCuenta(pedidos)

    expect(filas.map((f) => [f.nombre, f.modificaciones, f.precioUnitario, f.cantidad])).toEqual([
      ['Hamburguesa', 'Con Queso Extra, 1', 1700, 1],
      ['Hamburguesa', '', 1500, 1],
    ])
    expect(subtotalDeLaCuenta(filas)).toBe(3200)
  })

  it('el mismo plato con lo mismo se suma, también entre pedidos', () => {
    const pedidos = [
      { items: [linea('a', 'Milanesa', 2, 1500)] },
      { items: [linea('b', 'Milanesa', 1, '1500.00')] },
    ]

    const filas = filasDeLaCuenta(pedidos)

    expect(filas).toHaveLength(1)
    expect(filas[0]).toMatchObject({ nombre: 'Milanesa', cantidad: 3, precioUnitario: 1500 })
  })

  it('el subtotal es la suma de sus filas, sin lo cancelado', () => {
    const pedidos = [{ items: [linea('a', 'Provoleta', 2, 2300, { cantidadEditada: 1 }), linea('b', 'Rabas', 1, 3100, { cantidadEditada: 0 })] }]

    expect(subtotalDeLaCuenta(filasDeLaCuenta(pedidos))).toBe(2300)
  })
})
