import { redactarTexto } from './redactar'

/** Los headers que se loguean. Todo lo demás (authorization, cookie, x-signature, x-forwarded-for…) queda afuera. */
const HEADERS_PERMITIDOS = ['user-agent', 'content-type', 'content-length', 'origin'] as const

const MAX_MENSAJE = 500
const MAX_FRAMES = 15

type ReqSerializada = { id?: unknown; method?: string; url?: string; headers?: Record<string, unknown>; raw?: unknown }

/** La URL sin el query: ahí viajan el `code` y el `state` del callback de OAuth de Mercado Pago. */
export function urlSinQuery(url: string | undefined): string | undefined {
  return url?.split('?')[0]
}

/** Del request, solo método, path sin query y los headers de la lista permitida. */
export function serializarReq(req: ReqSerializada) {
  const origen = (req.headers ?? (req.raw as ReqSerializada | undefined)?.headers ?? {}) as Record<string, unknown>
  const headers: Record<string, unknown> = {}
  for (const nombre of HEADERS_PERMITIDOS) if (origen[nombre] !== undefined) headers[nombre] = origen[nombre]
  return { id: req.id, method: req.method, url: urlSinQuery(req.url), headers }
}

export function serializarRes(res: { statusCode?: number }) {
  return { statusCode: res.statusCode }
}

// pino-http le pasa a `err` el error ya pasado por el serializador estándar: el nombre de la clase llega como `type`.
type ErrorDeLog = Partial<Error> & { type?: string; code?: unknown; status?: unknown; clientVersion?: unknown }

const nombreDelError = (err: ErrorDeLog) => err.type ?? err.constructor?.name ?? err.name ?? 'Error'

const esPrisma = (err: ErrorDeLog) => nombreDelError(err).startsWith('PrismaClient') || err.clientVersion !== undefined

/**
 * El mensaje del error, listo para loguear. Los errores de Prisma traen en el mensaje los valores de la consulta
 * (emails, ids, datos del pedido): de ellos solo sale el código.
 */
export function mensajeDelError(err: ErrorDeLog): string {
  if (esPrisma(err)) return `Error de Prisma${typeof err.code === 'string' ? ` ${err.code}` : ''}`
  return redactarTexto(String(err.message ?? '')).slice(0, MAX_MENSAJE)
}

/**
 * Serializador de `err` con lista permitida. El de pino por defecto copia todas las propiedades enumerables del error,
 * y ahí viajan `requestBodyValues` y la URL (con la key) de los errores del SDK de IA o los valores de los de Prisma.
 */
export function serializarErr(err: ErrorDeLog) {
  const frames = String(err.stack ?? '')
    .split('\n')
    .filter((linea) => /^\s+at /.test(linea))
    .slice(0, MAX_FRAMES)
    .map(redactarTexto)
  return {
    type: nombreDelError(err),
    message: mensajeDelError(err),
    ...(typeof err.code === 'string' && { code: err.code }),
    ...(typeof err.status === 'number' && { status: err.status }),
    // Sin la primera línea de la pila (es el mensaje, que ya sale arriba y redactado) y con el resto por redactarTexto.
    stack: frames.join('\n'),
  }
}
