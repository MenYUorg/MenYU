import { BadRequestException } from '@nestjs/common'

/**
 * El día de un local va de medianoche a medianoche en Argentina, no en UTC (el huso del servidor): con los cortes en UTC,
 * lo vendido de 21 a 24 caía en el día siguiente (B-63 de docs/calidad/revision-bugs).
 */

// Argentina no tiene horario de verano desde 2009: siempre UTC-3.
export const ZONA_DE_LA_APP = '-03:00'
const DESFASE_MS = 3 * 60 * 60 * 1000
const UN_DIA_MS = 24 * 60 * 60 * 1000
const FORMA_DE_DIA = /^\d{4}-\d{2}-\d{2}$/

/** `true` si es un `AAAA-MM-DD` de un día que existe (no el 30 de febrero). */
export function esUnDia(texto: unknown): texto is string {
  if (typeof texto !== 'string' || !FORMA_DE_DIA.test(texto)) return false
  const fecha = new Date(`${texto}T00:00:00.000Z`)
  return !Number.isNaN(fecha.getTime()) && fecha.toISOString().startsWith(texto)
}

/** El día en curso en Argentina, como `AAAA-MM-DD`. */
export function hoyEnArgentina(ahora: Date = new Date()): string {
  return new Date(ahora.getTime() - DESFASE_MS).toISOString().slice(0, 10)
}

export function diaAnterior(dia: string): string {
  return new Date(Date.parse(`${dia}T00:00:00.000Z`) - UN_DIA_MS).toISOString().slice(0, 10)
}

/**
 * Los instantes en que empieza `desde` y termina `hasta`, dos días de Argentina. El que no viene (o viene vacío) es hoy.
 * 400 si alguno no es un día.
 */
export function rangoDeDias(desde?: string, hasta?: string, ahora: Date = new Date()): { inicio: Date; fin: Date } {
  const hoy = hoyEnArgentina(ahora)
  const primero = desde || hoy
  const ultimo = hasta || hoy
  if (!esUnDia(primero) || !esUnDia(ultimo)) throw new BadRequestException('Las fechas van como AAAA-MM-DD')
  return {
    inicio: new Date(`${primero}T00:00:00.000${ZONA_DE_LA_APP}`),
    fin: new Date(`${ultimo}T23:59:59.999${ZONA_DE_LA_APP}`),
  }
}
