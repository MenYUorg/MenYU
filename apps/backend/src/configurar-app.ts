import { RequestMethod, ValidationPipe } from '@nestjs/common'
import { NestExpressApplication } from '@nestjs/platform-express'
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger'
import helmet from 'helmet'
import { rechazarCaracterNuloEnLaDireccion } from './common/direccion-sin-caracter-nulo'
import { isAllowedOrigin } from './common/is-allowed-origin'
import { saltosDeProxy } from './common/trust-proxy'

/** El ValidationPipe global: lo usa `configurarApp` y los helpers de test que arman una app sin pasar por ahí. */
export const pipeDeValidacion = () => new ValidationPipe({ whitelist: true, transform: true })

/** Swagger solo se monta con `SWAGGER_ENABLED=true`: apagado por defecto, también en staging y producción. */
export const swaggerHabilitado = (env: NodeJS.ProcessEnv = process.env) => env.SWAGGER_ENABLED?.trim() === 'true'

/**
 * Todo lo que `main.ts` le pone a la app antes de escuchar. Vive acá, y no inline en `bootstrap`, para que los tests
 * de configuración (`configurar-app.spec.ts`) corran la misma que producción y no una copia.
 */
export function configurarApp(app: NestExpressApplication): void {
  // La IP real detrás del edge de Railway, sin confiar en un X-Forwarded-For inventado (common/trust-proxy.ts).
  app.set('trust proxy', saltosDeProxy())

  // Antes que CORS y que cualquier ruta: los headers salen en todas las respuestas, incluidas las de error.
  // `cross-origin` en CORP: los frontends (otro origen) leen la API con fetch; con el valor por defecto
  // (`same-origin`) el navegador bloquearía esas respuestas.
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }))

  app.enableCors({
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
      callback(null, isAllowedOrigin(origin))
    },
    credentials: true,
    // Para que el JS de los frontends pueda leer el id de correlación de la respuesta (logging/configuracion-de-logs.ts).
    exposedHeaders: ['x-request-id'],
  })
  // Después de CORS, para que las apps puedan leer el 400; antes que las rutas y sus guards.
  app.use(rechazarCaracterNuloEnLaDireccion)
  app.setGlobalPrefix('api', { exclude: [{ path: 'health', method: RequestMethod.GET }] })
  app.useGlobalPipes(pipeDeValidacion())

  if (swaggerHabilitado()) {
    const config = new DocumentBuilder()
      .setTitle('MenYu API')
      .setVersion('1.0')
      // Access token de Supabase (docs/auth/specs/auth.md): el único esquema desde la Fase 5.
      .addBearerAuth(
        { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'Access token de Supabase' },
        'supabase',
      )
      .build()
    const document = SwaggerModule.createDocument(app, config)
    SwaggerModule.setup('docs', app, document)
  }
}
