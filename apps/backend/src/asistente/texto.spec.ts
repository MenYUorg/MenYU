import { primeros, ultimos } from './texto'

// Cortar un texto en el medio de un emoji dejaba una mitad suelta en el prompt (revisión de la tanda 5, B-93 y B-97).

const EMOJI = '🍕' // dos unidades UTF-16
const sinMitadSuelta = (texto: string) => !/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(texto)

describe('primeros', () => {
  it('un texto que entra queda igual', () => {
    expect(primeros('hola', 4)).toBe('hola')
    expect(primeros('hola', 10)).toBe('hola')
  })

  it('corta en el largo pedido', () => {
    expect(primeros('hola mundo', 4)).toBe('hola')
  })

  it('si el corte caería en el medio de un emoji, lo deja afuera entero', () => {
    const texto = `${'a'.repeat(299)}${EMOJI}b`

    const recortado = primeros(texto, 300)

    expect(recortado).toBe('a'.repeat(299))
    expect(sinMitadSuelta(recortado)).toBe(true)
  })

  it('un emoji que entra completo se queda', () => {
    expect(primeros(`${'a'.repeat(298)}${EMOJI}b`, 300)).toBe(`${'a'.repeat(298)}${EMOJI}`)
  })
})

describe('ultimos', () => {
  it('un texto que entra queda igual', () => {
    expect(ultimos('hola', 4)).toBe('hola')
  })

  it('se queda con el final', () => {
    expect(ultimos('hola mundo', 5)).toBe('mundo')
  })

  it('si el corte caería en el medio de un emoji, lo deja afuera entero', () => {
    const texto = `a${EMOJI}${'b'.repeat(10)}`

    const recortado = ultimos(texto, 11)

    expect(recortado).toBe('b'.repeat(10))
    expect(sinMitadSuelta(recortado)).toBe(true)
  })

  it('un emoji que entra completo se queda', () => {
    expect(ultimos(`a${EMOJI}${'b'.repeat(10)}`, 12)).toBe(`${EMOJI}${'b'.repeat(10)}`)
  })
})
