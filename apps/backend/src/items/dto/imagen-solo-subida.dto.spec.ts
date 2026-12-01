import { plainToInstance } from 'class-transformer'
import { validateSync } from 'class-validator'
import { CreateItemDto } from './create-item.dto'
import { UpdateItemDto } from './update-item.dto'

// B-52: con el ValidationPipe (whitelist), lo que el DTO no declara se descarta: la imagen solo entra por la subida
describe('la imagen de un plato no se escribe como dirección', () => {
  it.each([
    ['el alta', CreateItemDto, { restauranteId: '6f1c2a40-1111-4a1b-9c3d-000000000001', nombre: 'Pan', precioBase: 1 }],
    ['la edición', UpdateItemDto, { nombre: 'Pan' }],
  ] as const)('%s descarta imagenUrl', (_caso, Dto, valido) => {
    const dto = plainToInstance(Dto as new () => object, { ...valido, imagenUrl: 'http://afuera.test/x.png' })

    const errores = validateSync(dto, { whitelist: true })

    expect(errores).toEqual([])
    expect(dto).not.toHaveProperty('imagenUrl')
  })
})
