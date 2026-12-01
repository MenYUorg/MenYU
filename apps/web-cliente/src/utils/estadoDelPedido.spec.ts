import { describe, expect, it } from 'vitest'
import {
  anuncioDelCambioDeEstado,
  cambiaronLasCantidades,
  cantidadVigente,
  estadoEnUnaFrase,
  hayLineasEditadas,
  platosDelPedido,
  TEXTO_DEL_ESTADO,
  tipoDeLaLinea,
} from './estadoDelPedido'

const plato = (nombre: string) => ({ item: { nombre } })

describe('TEXTO_DEL_ESTADO', () => {
  it('cada estado del backend tiene su texto, y "listo" no se confunde con "en preparación"', () => {
    expect(TEXTO_DEL_ESTADO).toEqual({
      pendiente: 'Enviado a cocina',
      en_preparacion: 'En preparación',
      listo: 'Listo para servir',
      entregado: 'Entregado',
      anulado: 'Cancelado',
    })
  })
})

describe('estadoEnUnaFrase', () => {
  it('es el mismo texto, en minúscula para ir en medio de una frase', () => {
    expect(estadoEnUnaFrase('pendiente')).toBe('enviado a cocina')
    expect(estadoEnUnaFrase('listo')).toBe('listo para servir')
    expect(estadoEnUnaFrase('anulado')).toBe('cancelado')
  })
})

describe('platosDelPedido', () => {
  it.each([
    [[], ''],
    [[plato('Hamburguesa')], 'Hamburguesa'],
    [[plato('Hamburguesa'), plato('Agua')], 'Hamburguesa y Agua'],
    [[plato('Hamburguesa'), plato('Agua'), plato('Flan')], 'Hamburguesa y 2 más'],
    [[plato('Hamburguesa'), plato('Agua'), plato('Flan'), plato('Café')], 'Hamburguesa y 3 más'],
  ])('%j → "%s"', (items, esperado) => {
    expect(platosDelPedido(items)).toBe(esperado)
  })
})

describe('anuncioDelCambioDeEstado', () => {
  it('"Tu pedido de {plato} está {estado}"', () => {
    expect(anuncioDelCambioDeEstado([plato('Hamburguesa doble')], 'listo')).toBe('Tu pedido de Hamburguesa doble está listo para servir')
    expect(anuncioDelCambioDeEstado([plato('Milanesa'), plato('Agua')], 'en_preparacion')).toBe('Tu pedido de Milanesa y Agua está en preparación')
  })

  it('un pedido sin platos (no debería pasar) es "Tu pedido" a secas', () => {
    expect(anuncioDelCambioDeEstado([], 'entregado')).toBe('Tu pedido está entregado')
  })
})

// B-18 de docs/calidad/revision-bugs: el mozo puede bajar la cantidad de un plato o cancelarlo (`cantidadEditada`), y el cobro
// usa esa cantidad. "Mis pedidos" seguía diciendo la original, también al recargar. Ahora dice la vigente y, si cambió, la de antes.
describe('tipoDeLaLinea (una línea del pedido: igual, modificada o cancelada por el mozo)', () => {
  const linea = (cantidad: number, cantidadEditada: number | null | undefined) => ({ id: 'i1', cantidad, cantidadEditada })

  it.each([
    ['sin editar (null)', linea(2, null), 'normal'],
    ['sin el campo (un pedido que llegó antes de la edición)', linea(2, undefined), 'normal'],
    ['editada a la misma cantidad (no cambió nada)', linea(2, 2), 'normal'],
    ['bajó de 3 a 1', linea(3, 1), 'modificada'],
    ['cancelada (0)', linea(3, 0), 'cancelada'],
  ])('%s', (_caso, l, esperado) => {
    expect(tipoDeLaLinea(l)).toBe(esperado)
  })
})

describe('cantidadVigente (la que se cobra)', () => {
  it('es la que dejó el mozo; si no la tocó, la original; y 0 si canceló el plato', () => {
    expect(cantidadVigente({ cantidad: 3, cantidadEditada: 1 })).toBe(1)
    expect(cantidadVigente({ cantidad: 3, cantidadEditada: 0 })).toBe(0)
    expect(cantidadVigente({ cantidad: 3, cantidadEditada: null })).toBe(3)
    expect(cantidadVigente({ cantidad: 3 })).toBe(3)
  })
})

describe('hayLineasEditadas', () => {
  const l = (cantidad: number, cantidadEditada?: number | null) => ({ id: 'x', cantidad, cantidadEditada, item: { nombre: 'A' } })

  it('es verdadero si alguna línea cambió de cantidad, también si la cancelaron', () => {
    expect(hayLineasEditadas([l(1), l(3, 1)])).toBe(true)
    expect(hayLineasEditadas([l(2, 0)])).toBe(true)
  })

  it('es falso si ninguna cambió', () => {
    expect(hayLineasEditadas([l(1), l(2, null), l(3, 3)])).toBe(false)
    expect(hayLineasEditadas([])).toBe(false)
  })
})

describe('cambiaronLasCantidades (entre dos versiones del mismo pedido)', () => {
  const l = (id: string, cantidad: number, cantidadEditada?: number | null) => ({ id, cantidad, cantidadEditada })

  it('detecta que el mozo bajó o canceló un plato', () => {
    expect(cambiaronLasCantidades([l('a', 3), l('b', 1)], [l('a', 3, 1), l('b', 1)])).toBe(true)
    expect(cambiaronLasCantidades([l('a', 3)], [l('a', 3, 0)])).toBe(true)
  })

  it('no avisa si lo vigente es lo mismo, aunque el campo venga distinto (null o igual a la original)', () => {
    expect(cambiaronLasCantidades([l('a', 3)], [l('a', 3, null)])).toBe(false)
    expect(cambiaronLasCantidades([l('a', 3)], [l('a', 3, 3)])).toBe(false)
    expect(cambiaronLasCantidades([l('a', 3, 1)], [l('a', 3, 1)])).toBe(false)
  })

  it('un cambio de estado (mismas cantidades) no es una edición', () => {
    expect(cambiaronLasCantidades([l('a', 2), l('b', 1)], [l('a', 2), l('b', 1)])).toBe(false)
  })
})
