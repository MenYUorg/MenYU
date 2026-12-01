import { plainToInstance } from 'class-transformer'
import { validateSync } from 'class-validator'
import { CrearInvitacionDto } from './crear-invitacion.dto'

// B-51: Postgres no guarda el carácter nulo: la invitación mandaba el mail y recién después fallaba
describe('CrearInvitacionDto', () => {
  const con = (nombre: string) =>
    validateSync(plainToInstance(CrearInvitacionDto, { email: 'ana@menyu.test', nombre, rol: 'MOZO', restauranteId: '6f1c2a40-1111-4a1b-9c3d-000000000001' }))

  it('un nombre con el carácter nulo se rechaza antes de llamar a Supabase', () => {
    expect(con('Ana\u0000').map((e) => e.property)).toEqual(['nombre'])
  })

  it('un nombre común, con acentos, pasa', () => {
    expect(con('Ana Pérez')).toEqual([])
  })
})
