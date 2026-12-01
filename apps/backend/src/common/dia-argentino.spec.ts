import { BadRequestException } from '@nestjs/common'
import { diaAnterior, hoyEnArgentina, rangoDeDias } from './dia-argentino'

// B-63 de docs/calidad/revision-bugs: el día se cortaba en UTC, tres horas antes de la medianoche de Argentina.
describe('el día de Argentina', () => {
  it.each([
    ['2026-11-21T01:30:00Z', '2026-11-20'], // 22:30 del 20
    ['2026-11-21T02:59:59Z', '2026-11-20'],
    ['2026-11-21T03:00:00Z', '2026-11-21'], // medianoche
    ['2027-01-01T02:00:00Z', '2026-12-31'],
  ])('en %s, hoy es %s', (instante, dia) => {
    expect(hoyEnArgentina(new Date(instante))).toBe(dia)
  })

  it.each([
    ['2026-11-21', '2026-11-20'],
    ['2027-01-01', '2026-12-31'],
    ['2028-03-01', '2028-02-29'],
  ])('el anterior a %s es %s', (dia, anterior) => {
    expect(diaAnterior(dia)).toBe(anterior)
  })

  it('un rango va de la medianoche del primer día al último instante del último', () => {
    expect(rangoDeDias('2026-11-20', '2026-11-21')).toEqual({
      inicio: new Date('2026-11-20T03:00:00.000Z'),
      fin: new Date('2026-11-22T02:59:59.999Z'),
    })
  })

  it('lo que no viene es hoy', () => {
    const ahora = new Date('2026-11-21T01:30:00Z')

    expect(rangoDeDias(undefined, undefined, ahora)).toEqual(rangoDeDias('2026-11-20', '2026-11-20'))
    expect(rangoDeDias('2026-11-01', undefined, ahora)).toEqual(rangoDeDias('2026-11-01', '2026-11-20'))
    expect(rangoDeDias('', '', ahora)).toEqual(rangoDeDias('2026-11-20', '2026-11-20'))
  })

  it.each(['ayer', '2026-13-01', '2026-02-30', '2026-1-1', '2026-11-20T00:00:00Z'])('"%s" no es un día: 400', (texto) => {
    expect(() => rangoDeDias(texto, undefined)).toThrow(BadRequestException)
    expect(() => rangoDeDias(undefined, texto)).toThrow(BadRequestException)
  })

  it('un valor repetido en la query (una lista) tampoco', () => {
    expect(() => rangoDeDias(['2026-11-20', '2026-11-21'] as unknown as string, undefined)).toThrow(BadRequestException)
  })
})
