// Recortes de texto que no parten un emoji: JavaScript cuenta en unidades UTF-16, y un emoji o un carácter fuera del plano
// básico ocupa dos (un par sustituto). Cortar en el medio deja una mitad suelta, que va al modelo en el prompt y que un
// proveedor puede rechazar por inválida.

const esSustitutoAlto = (unidad: number) => unidad >= 0xd800 && unidad <= 0xdbff
const esSustitutoBajo = (unidad: number) => unidad >= 0xdc00 && unidad <= 0xdfff

/** Los primeros `max` caracteres, sin dejar la mitad de un emoji al final. */
export function primeros(texto: string, max: number): string {
  if (texto.length <= max) return texto
  const corte = esSustitutoAlto(texto.charCodeAt(max - 1)) ? max - 1 : max
  return texto.slice(0, corte)
}

/** Los últimos `max` caracteres, sin dejar la mitad de un emoji al principio. */
export function ultimos(texto: string, max: number): string {
  if (texto.length <= max) return texto
  const desde = texto.length - max
  return texto.slice(esSustitutoBajo(texto.charCodeAt(desde)) ? desde + 1 : desde)
}
