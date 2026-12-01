import { Prisma } from '@prisma/client'
import { aCentavos, importeDeLinea, restarMontos, sumarMontos, totalDeItems } from './montos'

// B-09 de docs/calidad/revision-bugs: los montos son pesos con a lo sumo dos decimales (Decimal(10,2)) y se sumaban como
// `number`, con el error de la coma flotante: 2500,15 × 3 daba 7500.450000000001, que es más que el 7500,45 que queda
// guardado como pago, y la mesa pagada completa no se cerraba. Acá, todo se cuenta en centavos enteros.

describe('montos', () => {
  describe('aCentavos', () => {
    it.each<[string, number | string | Prisma.Decimal, number]>([
      ['un entero', 1500, 150_000],
      ['con centavos', 2500.15, 250_015],
      ['un valor que en coma flotante queda apenas debajo (1.15 × 100 = 114.99999…)', 1.15, 115],
      ['un string de la base', '7500.45', 750_045],
      ['un Decimal de Prisma', new Prisma.Decimal('7500.45'), 750_045],
      ['cero', 0, 0],
    ])('%s', (_caso, monto, esperado) => {
      expect(aCentavos(monto)).toBe(esperado)
    })
  })

  describe('importeDeLinea', () => {
    it('2500,15 × 3 es exactamente 7500,45 (con number daba 7500.450000000001)', () => {
      expect(2500.15 * 3).not.toBe(7500.45) // el problema de partida
      expect(importeDeLinea(2500.15, 3)).toBe(7500.45)
    })

    it('acepta el Decimal que devuelve la base', () => {
      expect(importeDeLinea(new Prisma.Decimal('2500.15'), 3)).toBe(7500.45)
    })
  })

  describe('totalDeItems', () => {
    it('usa la cantidad que corrigió el mozo, y una anulación (0) no suma nada', () => {
      const items = [
        { precioUnitario: 1000, cantidad: 3, cantidadEditada: 1 }, // bajó de 3 a 1
        { precioUnitario: 500, cantidad: 2, cantidadEditada: 0 }, // anulado
        { precioUnitario: 200, cantidad: 4, cantidadEditada: null }, // sin editar
        { precioUnitario: 100, cantidad: 1 }, // sin el campo
      ]
      expect(totalDeItems(items)).toBe(1000 + 0 + 800 + 100)
    })

    it('2500,15 × 3 más un Decimal de la base da el total exacto', () => {
      expect(totalDeItems([{ precioUnitario: 2500.15, cantidad: 3 }, { precioUnitario: new Prisma.Decimal('10.10'), cantidad: 1 }])).toBe(7510.55)
    })

    it('sin líneas, 0', () => {
      expect(totalDeItems([])).toBe(0)
    })
  })

  describe('sumarMontos', () => {
    it('suma sin arrastrar el error de la coma flotante', () => {
      expect(0.1 + 0.2).not.toBe(0.3) // el problema de partida
      expect(sumarMontos([0.1, 0.2])).toBe(0.3)
      expect(sumarMontos([3000.3, 4500.15])).toBe(7500.45)
    })

    it('suma Decimales y números mezclados, y una lista vacía da 0', () => {
      expect(sumarMontos([new Prisma.Decimal('10.10'), 20.2, '0.7'])).toBe(31)
      expect(sumarMontos([])).toBe(0)
    })

    it('lo que paga una mesa en partes cubre exacto el total', () => {
      const total = importeDeLinea(2500.15, 3) // 7500.45
      const pagos = [new Prisma.Decimal('3000.30'), new Prisma.Decimal('4500.15')]
      expect(sumarMontos(pagos) >= total).toBe(true)
      expect(restarMontos(total, sumarMontos(pagos))).toBe(0)
    })
  })

  describe('restarMontos', () => {
    it('resta al centavo: el saldo de una mesa pagada completa es 0 y no 1e-12', () => {
      expect(7500.450000000001 - 7500.45).toBeGreaterThan(0) // el problema de partida
      expect(restarMontos(7500.450000000001, 7500.45)).toBe(0)
    })

    it('un saldo pendiente se ve como el monto real', () => {
      expect(restarMontos(1000.1, 400.05)).toBe(600.05)
    })
  })
})
