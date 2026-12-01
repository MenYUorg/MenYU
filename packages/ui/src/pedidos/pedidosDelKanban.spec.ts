import { describe, expect, it } from 'vitest'
import { aplicarPedidoEditado } from './pedidosDelKanban'

type P = { id: string; estado: string; updatedAt?: string; pagado?: boolean; marca?: string }

const TABLERO = ['pendiente', 'en_preparacion', 'listo']
const T1 = '2026-11-20T10:00:00.000Z'
const T2 = '2026-11-20T10:05:00.000Z'
const p = (id: string, estado = 'pendiente', extra: Partial<P> = {}): P => ({ id, estado, updatedAt: T1, ...extra })

describe('aplicarPedidoEditado', () => {
  it('reemplaza por id el pedido que ya está, sin tocar los demás', () => {
    const prev = [p('a'), p('b')]

    const next = aplicarPedidoEditado(prev, p('b', 'pendiente', { marca: 'editado' }), TABLERO)

    expect(next).toEqual([p('a'), p('b', 'pendiente', { marca: 'editado' })])
    expect(prev[1].marca).toBeUndefined()
  })

  it('el mismo pedido dos veces deja una sola tarjeta', () => {
    const editado = p('a', 'pendiente', { marca: 'editado' })

    const next = aplicarPedidoEditado(aplicarPedidoEditado([p('a')], editado, TABLERO), editado, TABLERO)

    expect(next).toEqual([editado])
  })

  it('con el mismo updatedAt reemplaza: editar las cantidades de un ítem no toca la fila del pedido', () => {
    const next = aplicarPedidoEditado([p('a')], p('a', 'pendiente', { marca: 'cantidades nuevas' }), TABLERO)

    expect(next[0].marca).toBe('cantidades nuevas')
  })

  it('con un updatedAt más nuevo reemplaza (y cambia de estado)', () => {
    const next = aplicarPedidoEditado([p('a', 'en_preparacion')], p('a', 'listo', { updatedAt: T2 }), TABLERO)

    expect(next).toEqual([p('a', 'listo', { updatedAt: T2 })])
  })

  it('un pedido con un updatedAt anterior al que está no cambia nada: no hace retroceder la tarjeta de listo a en_preparacion', () => {
    const prev = [p('a', 'listo', { updatedAt: T2 }), p('b')]

    const next = aplicarPedidoEditado(prev, p('a', 'en_preparacion', { updatedAt: T1 }), TABLERO)

    expect(next).toBe(prev)
    expect(next[0].estado).toBe('listo')
  })

  it.each([
    ['el que llega no tiene updatedAt', { updatedAt: undefined }, { updatedAt: T2 }],
    ['el que está no tiene updatedAt', { updatedAt: T1 }, { updatedAt: undefined }],
    ['una fecha ilegible', { updatedAt: 'ayer' }, { updatedAt: T2 }],
  ])('si falta o no se puede leer el updatedAt (%s) no se inventa nada: reemplaza', (_caso, llega, esta) => {
    const next = aplicarPedidoEditado([p('a', 'listo', esta)], p('a', 'en_preparacion', llega), TABLERO)

    expect(next[0].estado).toBe('en_preparacion')
  })

  it('conserva el `pagado` que ya tenía: el payload de la edición no lo trae', () => {
    const next = aplicarPedidoEditado([p('a', 'pendiente', { pagado: true })], p('a', 'pendiente'), TABLERO)

    expect(next[0].pagado).toBe(true)
  })

  it('un pedido ausente se inserta', () => {
    const next = aplicarPedidoEditado([p('a')], p('nuevo', 'en_preparacion'), TABLERO)

    expect(next.map((x) => x.id)).toEqual(['nuevo', 'a'])
  })

  it.each(['anulado', 'entregado'])('un pedido %s sale del tablero, esté o no', (estado) => {
    expect(aplicarPedidoEditado([p('a'), p('b')], p('a', estado), TABLERO).map((x) => x.id)).toEqual(['b'])
    expect(aplicarPedidoEditado([p('b')], p('a', estado), TABLERO).map((x) => x.id)).toEqual(['b'])
  })
})
