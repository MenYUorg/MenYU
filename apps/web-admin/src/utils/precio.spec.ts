import { mostrarPrecio, parsearPrecio, textoDePrecio } from './precio'

// B-61 de docs/calidad/revision-bugs: un campo numérico leía "12.000" como 12 y el plato se guardaba mil veces más barato.
describe('parsearPrecio (formato argentino)', () => {
  it.each([
    ['0', 0],
    ['1500', 1500],
    ['1.500', 1500],
    ['12.000', 12000],
    ['1.234.567', 1234567],
    ['1500,50', 1500.5],
    ['1500,5', 1500.5],
    ['1.500,50', 1500.5],
    ['4200.5', 4200.5],
    ['1500.50', 1500.5],
    [' $ 1.500 ', 1500],
  ])('"%s" es %s', (texto, valor) => {
    expect(parsearPrecio(texto)).toBe(valor)
  })

  it.each(['', '  ', 'abc', '-1', '1,500', '1.50,5', '1.500.50', '15,', '1.5.0', '1e3'])('"%s" no es un precio', (texto) => {
    expect(parsearPrecio(texto)).toBeNull()
  })
})

describe('mostrarPrecio y textoDePrecio', () => {
  it.each([
    [1500, '$1.500'],
    [12000, '$12.000'],
    [1500.5, '$1.500,50'],
    [0, '$0'],
  ])('%s se muestra como %s', (valor, texto) => {
    expect(mostrarPrecio(valor)).toBe(texto)
  })

  it.each([
    [5000, '5000'],
    ['300', '300'],
    [1500.5, '1500,50'],
    ['4200.5', '4200,50'],
  ])('en el campo, %s se escribe %s (y se vuelve a leer igual)', (valor, texto) => {
    expect(textoDePrecio(valor)).toBe(texto)
    expect(parsearPrecio(textoDePrecio(valor))).toBe(Number(valor))
  })
})
