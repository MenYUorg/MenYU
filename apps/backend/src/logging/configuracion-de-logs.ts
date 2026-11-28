import { randomUUID } from 'crypto'
import { stdTimeFunctions } from 'pino'
import type { IncomingMessage, ServerResponse } from 'http'
import { CENSURA, redactarTexto } from './redactar'
import { mensajeDelError, serializarErr, serializarReq, serializarRes, urlSinQuery } from './serializadores'

export const NIVELES = ['error', 'warn', 'info', 'debug'] as const
export type NivelDeLog = (typeof NIVELES)[number]

/** Un `x-request-id` entrante solo se reutiliza si es corto y de caracteres inofensivos (un UUID, el de Mercado Pago). */
const REQUEST_ID_VALIDO = /^[A-Za-z0-9_-]{8,64}$/

const CAMPOS_SECRETOS = ['code', 'state', 'token', 'access_token', 'refresh_token', 'key']

/** `LOG_LEVEL`, si es uno de los cuatro; si no, info en producción y debug en local. */
export function nivelDeLogs(env: NodeJS.ProcessEnv = process.env): NivelDeLog {
  const pedido = env.LOG_LEVEL?.trim().toLowerCase()
  if (NIVELES.includes(pedido as NivelDeLog)) return pedido as NivelDeLog
  return env.NODE_ENV === 'production' ? 'info' : 'debug'
}

/** El `x-request-id` del request si pasa la validación; si no, un UUID nuevo. */
export function idDelRequest(entrante: unknown): string {
  return typeof entrante === 'string' && REQUEST_ID_VALIDO.test(entrante) ? entrante : randomUUID()
}

/**
 * Las opciones de pino-http. Todo sale por stdout (Railway marca como error lo que sale por stderr), en JSON con
 * `level` como etiqueta ("info", "warn", "error") y `message` en vez de `msg`.
 *
 * `pino-pretty` es devDependency: la imagen de Docker no lo trae, así que el transporte solo se referencia fuera de
 * producción (NODE_ENV=production lo fija el Dockerfile también en staging).
 */
export function opcionesDePino(env: NodeJS.ProcessEnv = process.env) {
  const produccion = env.NODE_ENV === 'production'
  return {
    // En los tests (NODE_ENV=test) los logs se callan salvo que se pida un nivel.
    level: env.NODE_ENV === 'test' && !env.LOG_LEVEL ? 'silent' : nivelDeLogs(env),
    messageKey: 'message',
    // Cada línea del request lleva solo `reqId` (y no el `req` entero): es lo que se filtra en Railway.
    quietReqLogger: true,
    // Sin pid ni hostname (Railway ya sabe de qué servicio viene) y con la hora en ISO.
    base: null,
    timestamp: stdTimeFunctions.isoTime,
    // La línea de cierre es `error` con un 5xx y `info` en el resto: los 4xx (el 409 de las reglas de negocio, por
    // ejemplo) no son un problema del servidor y no deben llenar el warn.
    customLogLevel: (_req: IncomingMessage, res: ServerResponse, err?: Error) => (err || res.statusCode >= 500 ? 'error' : 'info'),
    formatters: { level: (label: string) => ({ level: label }) },
    genReqId: (req: IncomingMessage, res: ServerResponse) => {
      const id = idDelRequest(req.headers['x-request-id'])
      res.setHeader('x-request-id', id)
      return id
    },
    autoLogging: { ignore: (req: IncomingMessage) => urlSinQuery(req.url) === '/health' },
    serializers: { req: serializarReq, res: serializarRes, err: serializarErr },
    redact: {
      // `code` solo en el primer nivel: `err.code` (P2002, ECONNREFUSED…) es justo lo que sirve para diagnosticar.
      paths: [...CAMPOS_SECRETOS, ...CAMPOS_SECRETOS.filter((campo) => campo !== 'code').map((campo) => `*.${campo}`)],
      censor: CENSURA,
    },
    hooks: {
      // El texto libre pasa por redactarTexto. Con `{ err }` y sin mensaje, pino usaría `err.message` sin pasar por acá.
      logMethod(this: unknown, args: unknown[], metodo: (...a: unknown[]) => void) {
        const entrada = args.map((arg) => (typeof arg === 'string' ? redactarTexto(arg) : arg))
        const primero = entrada[0] as { err?: Parameters<typeof mensajeDelError>[0] } | undefined
        if (entrada[1] === undefined && primero && typeof primero === 'object' && typeof primero.err === 'object' && primero.err !== null) {
          entrada[1] = mensajeDelError(primero.err)
        }
        return metodo.apply(this, entrada)
      },
    },
    ...(produccion || env.NODE_ENV === 'test'
      ? {}
      : {
          transport: {
            target: 'pino-pretty',
            options: { colorize: true, messageKey: 'message', translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname' },
          },
        }),
  }
}
