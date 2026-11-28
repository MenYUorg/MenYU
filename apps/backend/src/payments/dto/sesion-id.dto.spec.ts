import { plainToInstance } from 'class-transformer'
import { validate } from 'class-validator'
import { SesionIdDto } from './sesion-id.dto'

const errores = (body: unknown) => validate(plainToInstance(SesionIdDto, body))

describe('SesionIdDto', () => {
  it('acepta un UUID', async () => {
    expect(await errores({ sesionId: '6f1c2a40-5555-4a1b-9c3d-000000000001' })).toHaveLength(0)
  })

  it.each([
    ['sin sesionId', {}],
    ['null', { sesionId: null }],
    ['vacío', { sesionId: '' }],
    ['un texto que no es UUID', { sesionId: 'sesion-1' }],
    ['un número', { sesionId: 123 }],
    ['un objeto (inyección de filtro de Prisma)', { sesionId: { contains: 'a' } }],
  ])('rechaza %s', async (_caso, body) => {
    const resultado = await errores(body)
    expect(resultado).toHaveLength(1)
    expect(resultado[0].property).toBe('sesionId')
  })
})
