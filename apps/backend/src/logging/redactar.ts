/**
 * Red de seguridad para el texto libre de los logs: los paths de `redact` de pino solo cubren campos con nombre, no lo
 * que viaja dentro de un mensaje (el mensaje de un error de Supabase con el email, una URL con `?key=`, un JWT).
 */
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g
const JWT = /eyJ[\w-]+\.[\w-]+\.[\w-]+/g
const BEARER = /\bBearer\s+[\w.~+/=-]+/gi
const PARAMETRO_SECRETO = /([?&](?:key|token|code|state|access_token|refresh_token)=)[^&\s"'<>]+/gi

export const CENSURA = '[REDACTED]'

export function redactarTexto(texto: string): string {
  return texto
    .replace(JWT, CENSURA)
    .replace(BEARER, `Bearer ${CENSURA}`)
    .replace(PARAMETRO_SECRETO, `$1${CENSURA}`)
    .replace(EMAIL, CENSURA)
}
