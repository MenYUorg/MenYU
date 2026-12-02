export const MENSAJE_SIN_CONEXION = 'No pudimos conectarnos. Revisá tu conexión e intentá de nuevo.'

/**
 * No hubo respuesta: sin conexión, el servidor no contesta o la respuesta se cortó. No lleva `status`: así los stores lo
 * distinguen de un rechazo del servidor (`errorStatus === null` es "no hay conexión"). Antes la persona veía el texto del
 * navegador, "Failed to fetch" o "Load failed" (B-132).
 */
export class ErrorDeRed extends Error {
  constructor() {
    super(MENSAJE_SIN_CONEXION)
    this.name = 'ErrorDeRed'
  }
}

export const esErrorDeRed = (error: unknown): error is ErrorDeRed => error instanceof ErrorDeRed
