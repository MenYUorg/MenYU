/**
 * La baja de un restaurante o de una marca corta el acceso de su personal (`AccesoService` no cuenta las membresías de lo que
 * está de baja): un turno de caja que quedara abierto no lo podría cerrar nadie, y las mesas que se dejan terminar seguirían
 * cobrando con Mercado Pago en esa caja hasta la reactivación (B-20 de docs/calidad/revision-bugs). Por eso ROOT no puede dar de
 * baja mientras haya un turno abierto: lo cierra primero el personal del restaurante.
 */
export function mensajeBajaConTurnoAbierto(restaurante: string): string {
  return `No se puede dar de baja «${restaurante}»: tiene un turno de caja abierto. Su personal tiene que cerrarlo primero.`
}

export function mensajeBajaDeMarcaConTurnoAbierto(marca: string, sucursal: string): string {
  return `No se puede dar de baja la marca «${marca}»: la sucursal «${sucursal}» tiene un turno de caja abierto. Su personal tiene que cerrarlo primero.`
}
