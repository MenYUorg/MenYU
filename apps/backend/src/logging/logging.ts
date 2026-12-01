import { INestApplication } from '@nestjs/common'
import { Logger, LoggerModule } from 'nestjs-pino'
import { opcionesDePino } from './configuracion-de-logs'

/**
 * El módulo de logs de la app. `salida` solo la pasan los tests, para capturar las líneas; sin ella pino escribe en
 * stdout (o en pino-pretty, fuera de producción).
 */
export const moduloDeLogs = (env: NodeJS.ProcessEnv = process.env, salida?: NodeJS.WritableStream) =>
  LoggerModule.forRoot({
    pinoHttp: salida ? [{ ...opcionesDePino(env), transport: undefined }, salida] : opcionesDePino(env),
  })

/**
 * Que el Logger de Nest (los `new Logger(...)` de los services, y los de Nest mismo) escriba por pino: así cada línea de
 * un request lleva su `reqId`, sin tocar esas llamadas. En `main.ts` va con `bufferLogs: true` en el create.
 */
export function usarLogDePino(app: INestApplication): void {
  app.useLogger(app.get(Logger))
}
