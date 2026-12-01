import { beforeEach, describe, expect, it } from 'vitest'
import { recordarVuelta, tomarVuelta } from './vuelta'

// B-55: adónde volver después de recuperar la contraseña
describe('la vuelta pendiente', () => {
  const CARTA = 'https://mesa.menyu-app.com/restaurante/r-1'

  beforeEach(() => localStorage.clear())

  it('se usa una sola vez', () => {
    recordarVuelta('ana@menyu.com', CARTA)

    expect(tomarVuelta('ana@menyu.com')).toBe(CARTA)
    expect(tomarVuelta('ana@menyu.com')).toBeNull()
  })

  it('pedir el mail sin redirect borra el anterior', () => {
    recordarVuelta('ana@menyu.com', CARTA)
    recordarVuelta('ana@menyu.com', null)

    expect(tomarVuelta('ana@menyu.com')).toBeNull()
  })

  it('con algo ilegible guardado, nada', () => {
    localStorage.setItem('menyu_auth_vuelta', 'no es json')

    expect(tomarVuelta('ana@menyu.com')).toBeNull()
  })
})
