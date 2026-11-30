import { BadRequestException } from '@nestjs/common'
import { importeDeLinea, Monto } from './montos'

/**
 * Las reglas de las modificaciones de ingredientes de un plato (agregar un extra, quitar un ingrediente), las mismas para
 * `POST /orders` (el comensal desde web-cliente) y `POST /pedidos`. Salen de lo que ya hace la pantalla del plato:
 * - solo se quita lo removible, y de a una unidad;
 * - solo se agrega lo agregable, de 1 a `cantidadMax` unidades enteras;
 * - un ingrediente se modifica una sola vez por plato;
 * - quitar NO cambia el precio, y agregar suma `precioExtra × cantidad` a precio normal (B-08 y B-14 de
 *   docs/calidad/revision-bugs: `POST /pedidos` restaba el extra al quitar, sin tope de cantidad, y `POST /orders` guardaba
 *   sin cobrar los ingredientes de otro plato).
 */

export interface IngredienteDelPlato {
  id: string
  esAgregable: boolean
  esRemovible: boolean
  precioExtra: Monto
  cantidadMax: number
}

export interface ModificacionPedida {
  itemIngredienteId: string
  /** `agregar` o `quitar`, en minúsculas o mayúsculas (los dos endpoints las guardan distinto). */
  accion: string
  cantidad: number
}

/** Un mismo ingrediente no se modifica dos veces en un plato (la base lo rechaza con un 500: acá es un 400). */
export function exigirModificacionesSinRepetir(mods: readonly Pick<ModificacionPedida, 'itemIngredienteId'>[]): void {
  const vistos = new Set<string>()
  for (const { itemIngredienteId } of mods) {
    if (vistos.has(itemIngredienteId)) {
      throw new BadRequestException('Un ingrediente no se puede modificar dos veces en el mismo plato')
    }
    vistos.add(itemIngredienteId)
  }
}

/**
 * Valida una modificación contra el ingrediente del plato y devuelve lo que SUMA al precio unitario, en pesos: lo de
 * `agregar`; `quitar` no suma nada. `ingrediente` es el ingrediente de ESE plato, o `undefined` si no lo es.
 */
export function extraDeLaModificacion(mod: ModificacionPedida, ingrediente: IngredienteDelPlato | undefined): number {
  if (!ingrediente) throw new BadRequestException('Ese ingrediente no pertenece al plato')

  const accion = mod.accion.toLowerCase()
  if (accion === 'quitar') {
    if (!ingrediente.esRemovible) throw new BadRequestException('Ese ingrediente no se puede quitar')
    if (mod.cantidad !== 1) throw new BadRequestException('Un ingrediente se quita de a una unidad')
    return 0
  }
  if (accion === 'agregar') {
    if (!ingrediente.esAgregable) throw new BadRequestException('Ese ingrediente no se puede agregar')
    if (!Number.isInteger(mod.cantidad) || mod.cantidad < 1 || mod.cantidad > ingrediente.cantidadMax) {
      throw new BadRequestException(`Ese ingrediente se puede agregar de 1 a ${ingrediente.cantidadMax} unidades`)
    }
    return importeDeLinea(ingrediente.precioExtra, mod.cantidad)
  }
  throw new BadRequestException('La acción de la modificación tiene que ser "agregar" o "quitar"')
}
