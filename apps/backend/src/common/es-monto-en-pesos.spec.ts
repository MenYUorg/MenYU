import 'reflect-metadata'
import { plainToInstance } from 'class-transformer'
import { validate } from 'class-validator'
import { CajaDeLaAperturaDto } from '../caja/dto/abrir-turno.dto'
import { DeclaradoDto } from '../caja/dto/cerrar-turno.dto'
import { RegistrarMovimientoDto } from '../caja/dto/registrar-movimiento.dto'
import { CreateItemDto } from '../items/dto/create-item.dto'
import { RegistrarCobroDto } from '../sessions/dto/registrar-cobro.dto'
import { esMontoEnPesos } from './es-monto-en-pesos'

// B-19 de docs/calidad/revision-bugs. `@IsNumber({ maxDecimalPlaces: 2 })` de class-validator hace
// `valor.toString().split('.')[1].length`: con un número que se escribe en notación exponencial (1e-7, 5e-7) no hay punto, y
// tira un TypeError que el ValidationPipe devuelve como 500. Un monto inválido tiene que ser un 400.

describe('esMontoEnPesos', () => {
  it.each([0, 1, 1500, 2500.15, 0.01, 0.07, 99_999_999.99, 7500.45])('%s es un monto válido', (monto) => {
    expect(esMontoEnPesos(monto)).toBe(true)
  })

  it.each([
    ['más de 2 decimales', 10.005],
    ['notación exponencial chica (1e-7)', 1e-7],
    ['notación exponencial chica (5e-7)', 5e-7],
    ['un resto de centavo', 0.001],
    ['NaN', NaN],
    ['Infinity', Infinity],
    ['un string', '10.50'],
    ['null', null],
    ['undefined', undefined],
  ])('%s no lo es', (_caso, valor) => {
    expect(esMontoEnPesos(valor)).toBe(false)
  })
})

describe('los DTO con montos rechazan lo inválido con errores de validación, no con una excepción (B-19)', () => {
  const errores = (Clase: new () => object, datos: object) => validate(plainToInstance(Clase, datos))

  it.each([
    ['CajaDeLaAperturaDto.fondoInicial', CajaDeLaAperturaDto, { cajaId: '6f1c2a40-1111-4a1b-9c3d-000000000001', fondoInicial: 1e-7 }, 'fondoInicial'],
    ['DeclaradoDto.efectivo', DeclaradoDto, { efectivo: 5e-7, debito: 0, credito: 0, transferencia: 0 }, 'efectivo'],
    ['RegistrarMovimientoDto.monto', RegistrarMovimientoDto, { tipo: 'ingreso', monto: 1e-7, motivo: 'x' }, 'monto'],
    ['CreateItemDto.precioBase', CreateItemDto, { nombre: 'Plato', precioBase: 1e-7, restauranteId: 'r' }, 'precioBase'],
    ['RegistrarCobroDto.propina', RegistrarCobroDto, { metodoPago: 'efectivo', propina: 1e-7 }, 'propina'],
  ])('%s con 1e-7: un error de validación, no un TypeError', async (_campo, Clase, datos, propiedad) => {
    const resultado = await errores(Clase as new () => object, datos)

    expect(resultado.some((e) => e.property === propiedad)).toBe(true)
  })

  it('un monto con centavos sigue siendo válido', async () => {
    const resultado = await errores(RegistrarMovimientoDto, { tipo: 'ingreso', monto: 1500.5, motivo: 'Cambio' })

    expect(resultado.some((e) => e.property === 'monto')).toBe(false)
  })
})
