import { yaEstabaResuelto } from './yaResuelto'

describe('yaEstabaResuelto', () => {
  it.each([400, 404, 409])('un %s dice que lo que se quería hacer ya no corresponde', (status) => {
    expect(yaEstabaResuelto(Object.assign(new Error('x'), { status }))).toBe(true)
  })

  it.each([401, 403, 500, 502, 503])('un %s no: es una falla, la tarjeta se queda', (status) => {
    expect(yaEstabaResuelto(Object.assign(new Error('x'), { status }))).toBe(false)
  })

  it('un error sin status (sin conexión), un valor raro o nada tampoco', () => {
    expect(yaEstabaResuelto(new Error('Failed to fetch'))).toBe(false)
    expect(yaEstabaResuelto('400')).toBe(false)
    expect(yaEstabaResuelto(null)).toBe(false)
    expect(yaEstabaResuelto(undefined)).toBe(false)
  })
})
