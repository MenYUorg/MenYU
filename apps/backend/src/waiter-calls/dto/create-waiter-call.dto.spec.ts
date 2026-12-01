import 'reflect-metadata'
import { plainToInstance } from 'class-transformer'
import { validate } from 'class-validator'
import { CreateWaiterCallDto } from './create-waiter-call.dto'

// B-31: el motivo era texto libre: se podía mandar un texto enorme que llegaba a toda la sala del salón, o "pedir_cuenta" para
// que el mozo viera el aviso de cuenta sin pasar por el pedido de efectivo (ese motivo lo crea el backend, no el comensal).
describe('CreateWaiterCallDto: el motivo', () => {
  const sesionId = '6f1c2a40-1111-4a1b-9c3d-000000000001'
  const errores = async (cuerpo: object) =>
    (await validate(plainToInstance(CreateWaiterCallDto, cuerpo))).filter((e) => e.property === 'motivo')

  it.each([['sin motivo', {}], ['general', { motivo: 'general' }]])('%s es válido', async (_caso, extra) => {
    expect(await errores({ sesionId, ...extra })).toHaveLength(0)
  })

  it.each([
    ['pedir_cuenta (lo crea el backend al pedir efectivo)', 'pedir_cuenta'],
    ['un texto libre', 'traeme otra cosa'],
    ['un texto enorme', 'x'.repeat(100_000)],
    ['vacío', ''],
    ['un número', 7],
  ])('%s se rechaza', async (_caso, motivo) => {
    expect(await errores({ sesionId, motivo })).toHaveLength(1)
  })
})
