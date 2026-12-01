import { registerDecorator, ValidationOptions } from 'class-validator'

/**
 * Un monto en pesos: un número finito con a lo sumo dos decimales (`Decimal(10,2)` en la base).
 *
 * Reemplaza a `@IsNumber({ maxDecimalPlaces: 2 })`, que en class-validator 0.15 hace `valor.toString().split('.')[1].length`
 * y tira un TypeError con un número que se escribe en notación exponencial (1e-7): el ValidationPipe lo devuelve como un 500
 * en vez de un 400 (B-19 de docs/calidad/revision-bugs). Se usa junto con `@IsNumber()`, `@Min` y `@Max`.
 */
export function esMontoEnPesos(valor: unknown): boolean {
  return typeof valor === 'number' && Number.isFinite(valor) && Math.round(valor * 100) / 100 === valor
}

export function EsMontoEnPesos(opciones?: ValidationOptions): PropertyDecorator {
  return (objeto, propiedad) =>
    registerDecorator({
      name: 'esMontoEnPesos',
      target: objeto.constructor,
      propertyName: propiedad as string,
      options: { message: `${String(propiedad)} debe ser un monto en pesos con hasta 2 decimales`, ...opciones },
      validator: { validate: esMontoEnPesos },
    })
}
