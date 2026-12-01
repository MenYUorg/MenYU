// Los precios se escriben como en Argentina: el punto separa los miles y la coma, los centavos. Un campo `type="number"`
// leía "12.000" como 12 y el plato se guardaba mil veces más barato (B-61 de docs/calidad/revision-bugs).

/** Con puntos de miles: 1.500 · 12.000,50 */
const CON_MILES = /^\d{1,3}(\.\d{3})+(,\d{1,2})?$/
/** Sin separador de miles, con coma o punto para uno o dos centavos: 1500 · 1500,5 · 1500.50 */
const SIN_MILES = /^\d+([.,]\d{1,2})?$/

/** El número que dice el texto, o null si no es un precio (negativo, con letras o ambiguo, como "1,500"). */
export function parsearPrecio(texto: string): number | null {
  const limpio = texto.replace(/[$\s]/g, '')
  if (CON_MILES.test(limpio)) return Number(limpio.replace(/\./g, '').replace(',', '.'))
  if (SIN_MILES.test(limpio)) return Number(limpio.replace(',', '.'))
  return null
}

/** "$1.500" o "$1.500,50": para mostrar lo que se va a guardar. */
export function mostrarPrecio(valor: number): string {
  const decimales = Number.isInteger(valor) ? 0 : 2
  return `$${valor.toLocaleString('es-AR', { minimumFractionDigits: decimales, maximumFractionDigits: 2 })}`
}

/** Un precio guardado como se escribe en un campo, sin puntos de miles: "1500" o "1500,50". */
export function textoDePrecio(valor: number | string): string {
  const numero = Number(valor)
  return Number.isInteger(numero) ? String(numero) : numero.toFixed(2).replace('.', ',')
}
