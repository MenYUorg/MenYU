import * as path from 'path'
import * as request from 'supertest'
import { Writable } from 'stream'
import { BadRequestException, Controller, Get, Logger, Query } from '@nestjs/common'
import { NestExpressApplication } from '@nestjs/platform-express'
import { Test } from '@nestjs/testing'
import { configurarApp } from '../configurar-app'
import { HealthController } from '../health/health.controller'
import { HealthService } from '../health/health.service'
import { PrismaService } from '../prisma/prisma.service'
import { moduloDeLogs, usarLogDePino } from './logging'
import { idDelRequest, nivelDeLogs, opcionesDePino } from './configuracion-de-logs'
import { redactarTexto } from './redactar'
import { serializarErr } from './serializadores'

const JWT_FALSO = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.firma_de_prueba_123'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

type Linea = Record<string, any>

// nestjs-pino arma un único pino-http por proceso: sin resetearlo, cada test heredaría el nivel y la salida del primero.
// No está en el export del paquete (es solo para tests), por eso se pide por su path.
const resetearPino = () =>
  require(path.join(path.dirname(require.resolve('nestjs-pino/package.json')), 'dist/cjs/PinoLogger.js')).__resetOutOfContextForTests()

/** Un error con la forma de los de Prisma: el mensaje trae los valores de la consulta y el objeto, la meta. */
class PrismaClientKnownRequestError extends Error {
  clientVersion = '6.19.3'
  constructor(
    mensaje: string,
    readonly code: string,
    readonly meta: unknown,
  ) {
    super(mensaje)
    this.name = 'PrismaClientKnownRequestError'
  }
}

@Controller()
class PruebaController {
  private readonly logger = new Logger('PruebaService')

  @Get('prueba')
  prueba(@Query('marca') marca?: string) {
    this.logger.log(`dentro del request ${marca ?? ''}`)
    return { ok: true }
  }

  @Get('lenta')
  async lenta(@Query('marca') marca: string) {
    this.logger.log(`antes ${marca}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
    this.logger.log(`despues ${marca}`)
    return { marca }
  }

  @Get('mp/callback')
  callback() {
    return { ok: true }
  }

  @Get('con-secretos')
  conSecretos() {
    this.logger.error(`falló para ana@ejemplo.com con ${JWT_FALSO}`)
    this.logger.warn({ code: 'codigo-oauth-123', usuario: { token: 'tok-secreto-456' } } as never)
    return { ok: true }
  }

  @Get('error-prisma')
  errorPrisma() {
    const err = new PrismaClientKnownRequestError(
      'Invalid `prisma.usuario.findUnique()` invocation: email "valor-sensible@ejemplo.com" cuenta 99887766',
      'P2002',
      { target: ['email'], valor: 'valor-sensible@ejemplo.com' },
    )
    this.logger.error(err)
    return { ok: true }
  }

  @Get('error-400')
  error400() {
    throw new BadRequestException('Falta algo')
  }

  @Get('error-500')
  error500() {
    throw new Error('Reventó con ana@ejemplo.com')
  }
}

describe('logs estructurados', () => {
  const prisma = { $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]) }
  let app: NestExpressApplication
  let texto: string

  const lineasCrudas = () => texto.split('\n').filter(Boolean)
  const lineas = (): Linea[] => lineasCrudas().map((linea) => JSON.parse(linea))

  /** Levanta la app real (configurarApp + el módulo de logs) con la salida de pino capturada. */
  const levantar = async (env: NodeJS.ProcessEnv = { NODE_ENV: 'production' }, conLogs = true) => {
    resetearPino()
    texto = ''
    const salida = new Writable({
      write(chunk, _enc, cb) {
        texto += chunk.toString()
        cb()
      },
    })
    const moduleRef = await Test.createTestingModule({
      imports: conLogs ? [moduloDeLogs(env, salida)] : [],
      controllers: [HealthController, PruebaController],
      providers: [HealthService, { provide: PrismaService, useValue: prisma }],
    }).compile()
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false })
    if (conLogs) usarLogDePino(app)
    configurarApp(app)
    await app.init()
    // Lo que Nest loguea al arrancar (rutas mapeadas) no es del request.
    texto = ''
    return request(app.getHttpServer())
  }

  afterEach(async () => {
    await app?.close()
    resetearPino()
  })

  describe('id de correlación', () => {
    it('la respuesta trae x-request-id (UUID) y todas las líneas del request lo llevan, también las de un Logger de Nest', async () => {
      // Arrange
      const http = await levantar()

      // Act
      const res = await http.get('/api/prueba')

      // Assert
      const id = res.headers['x-request-id']
      expect(id).toMatch(UUID)
      const delRequest = lineas().filter((l) => l.reqId === id)
      expect(delRequest.map((l) => l.message)).toEqual(expect.arrayContaining(['dentro del request ', 'request completed']))
      expect(lineas().every((l) => l.reqId === id)).toBe(true)
      expect(lineas().find((l) => l.message === 'dentro del request ')?.context).toBe('PruebaService')
    })

    it('un x-request-id entrante válido se respeta', async () => {
      // Arrange
      const http = await levantar()

      // Act
      const res = await http.get('/api/prueba').set('x-request-id', 'abc-123_DEF-456')

      // Assert
      expect(res.headers['x-request-id']).toBe('abc-123_DEF-456')
      expect(lineas().every((l) => l.reqId === 'abc-123_DEF-456')).toBe(true)
    })

    it.each([
      ['demasiado corto', 'abc'],
      ['demasiado largo', 'a'.repeat(65)],
      ['con caracteres raros', 'abc def;<script>'],
    ])('un x-request-id entrante %s se reemplaza por un UUID nuevo', async (_caso, entrante) => {
      // Arrange
      const http = await levantar()

      // Act
      const res = await http.get('/api/prueba').set('x-request-id', entrante)

      // Assert
      expect(res.headers['x-request-id']).toMatch(UUID)
      expect(texto).not.toContain(entrante)
    })

    it('dos requests concurrentes no mezclan sus ids', async () => {
      // Arrange
      const http = await levantar()

      // Act
      const [a, b] = await Promise.all([
        http.get('/api/lenta?marca=AAA').set('x-request-id', 'id-del-request-A'),
        http.get('/api/lenta?marca=BBB').set('x-request-id', 'id-del-request-B'),
      ])

      // Assert
      expect(a.headers['x-request-id']).toBe('id-del-request-A')
      expect(b.headers['x-request-id']).toBe('id-del-request-B')
      for (const l of lineas().filter((l) => /AAA/.test(l.message))) expect(l.reqId).toBe('id-del-request-A')
      for (const l of lineas().filter((l) => /BBB/.test(l.message))) expect(l.reqId).toBe('id-del-request-B')
      expect(lineas().filter((l) => /AAA|BBB/.test(l.message))).toHaveLength(4)
    })

    it('el CORS expone x-request-id a los frontends', async () => {
      // Arrange
      const http = await levantar()

      // Act
      const res = await http.get('/api/prueba').set('Origin', 'http://localhost:5173')

      // Assert
      expect(res.headers['access-control-expose-headers']).toContain('x-request-id')
    })

    it('/health no genera ninguna línea', async () => {
      // Arrange
      const http = await levantar()

      // Act
      const res = await http.get('/health')

      // Assert
      expect(res.status).toBe(200)
      expect(texto).toBe('')
    })

    it('idDelRequest: solo reutiliza un string válido', () => {
      expect(idDelRequest('12345678')).toBe('12345678')
      expect(idDelRequest(undefined)).toMatch(UUID)
      expect(idDelRequest(['12345678', '87654321'])).toMatch(UUID)
    })
  })

  describe('datos sensibles', () => {
    it('authorization, cookie, x-signature y el query del callback de OAuth no aparecen en ninguna línea', async () => {
      // Arrange
      const http = await levantar()

      // Act
      await http
        .get('/api/mp/callback?code=codigo-secreto-777&state=state-secreto-888')
        .set('Authorization', 'Bearer token-secreto-111')
        .set('Cookie', 'sb-ref-auth-token=cookie-secreta-222')
        .set('x-signature', 'ts=1,v1=firma-secreta-333')
        .set('User-Agent', 'agente-de-prueba')

      // Assert
      for (const secreto of ['codigo-secreto-777', 'state-secreto-888', 'token-secreto-111', 'cookie-secreta-222', 'firma-secreta-333']) {
        expect(texto).not.toContain(secreto)
      }
      const completada = lineas().find((l) => l.message === 'request completed')
      expect(completada?.req).toMatchObject({ method: 'GET', url: '/api/mp/callback' })
      expect(completada?.req.headers['user-agent']).toBe('agente-de-prueba')
      expect(Object.keys(completada?.req.headers)).not.toEqual(expect.arrayContaining(['authorization', 'cookie', 'x-signature']))
    })

    it('un error con un email y un JWT en el mensaje sale enmascarado, y los campos code y token se redactan', async () => {
      // Arrange
      const http = await levantar()

      // Act
      await http.get('/api/con-secretos')

      // Assert
      expect(texto).not.toContain('ana@ejemplo.com')
      expect(texto).not.toContain(JWT_FALSO)
      expect(texto).not.toContain('codigo-oauth-123')
      expect(texto).not.toContain('tok-secreto-456')
      expect(lineas().find((l) => l.level === 'error')?.message).toBe('falló para [REDACTED] con [REDACTED]')
    })

    it('un error de Prisma no reproduce los valores de la consulta, solo su código', async () => {
      // Arrange
      const http = await levantar()

      // Act
      await http.get('/api/error-prisma')

      // Assert
      expect(texto).not.toContain('valor-sensible')
      expect(texto).not.toContain('99887766')
      const linea = lineas().find((l) => l.level === 'error')
      expect(linea?.err).toMatchObject({ type: 'PrismaClientKnownRequestError', code: 'P2002', message: 'Error de Prisma P2002' })
      expect(linea?.err.meta).toBeUndefined()
      expect(linea?.message).toBe('Error de Prisma P2002')
    })

    it('un 500 sin manejar se loguea con la pila y el mensaje enmascarado', async () => {
      // Arrange
      const http = await levantar()

      // Act
      const res = await http.get('/api/error-500')

      // Assert
      expect(res.status).toBe(500)
      expect(texto).not.toContain('ana@ejemplo.com')
      const linea = lineas().find((l) => l.level === 'error')
      expect(linea?.err.message).toBe('Reventó con [REDACTED]')
      expect(linea?.err.stack).toContain('at ')
    })

    it('un error con un email y un JWT en el mensaje no aparece en ninguna parte de la línea serializada, stack incluido', async () => {
      // Arrange: el stack real de un Error empieza por "Error: <mensaje>"
      const http = await levantar()
      const err = new Error(`falló para ana@ejemplo.com con ${JWT_FALSO}`)
      expect(err.stack).toContain('ana@ejemplo.com')
      new Logger('Stack').error(err)

      // Act
      await http.get('/api/prueba')

      // Assert
      const linea = lineasCrudas().find((l) => l.includes('"Stack"')) ?? ''
      expect(linea).not.toBe('')
      expect(linea).not.toContain('ana@ejemplo.com')
      expect(linea).not.toContain(JWT_FALSO)
      expect(linea).not.toContain('eyJhbGci')
    })

    it('serializarErr redacta también las líneas de la pila que traigan el mensaje (un mensaje de varias líneas)', () => {
      // Arrange
      const err = new Error('x')
      err.stack = `Error: x
    at f (a.ts:1:1) ana@ejemplo.com
    at g (b.ts:2:2) ${JWT_FALSO}`

      // Act
      const salida = JSON.stringify(serializarErr(err))

      // Assert
      expect(salida).not.toContain('ana@ejemplo.com')
      expect(salida).not.toContain(JWT_FALSO)
    })

    it.each([
      ['un email', 'escribió ana.perez+x@ejemplo.com ayer', 'escribió [REDACTED] ayer'],
      ['un Bearer', 'header Bearer abc.def-ghi', 'header Bearer [REDACTED]'],
      ['una key en la URL', 'GET https://api.ejemplo.com/v1?key=AIzaSECRETA&alt=sse', 'GET https://api.ejemplo.com/v1?key=[REDACTED]&alt=sse'],
      ['un texto sin nada sensible', 'conectado: socket-1', 'conectado: socket-1'],
    ])('redactarTexto enmascara %s', (_caso, entrada, esperado) => {
      expect(redactarTexto(entrada)).toBe(esperado)
    })
  })

  describe('nivel', () => {
    it('LOG_LEVEL=warn suprime info y debug pero deja pasar warn y error', async () => {
      // Arrange
      const http = await levantar({ NODE_ENV: 'production', LOG_LEVEL: 'warn' })
      const logger = new Logger('Nivel')

      // Act
      await http.get('/api/prueba')
      logger.debug('un debug')
      logger.warn('un warn')
      logger.error('un error')

      // Assert
      expect(lineas().map((l) => l.message)).toEqual(['un warn', 'un error'])
    })

    it.each([
      [{ NODE_ENV: 'production' }, 'info'],
      [{}, 'debug'],
      [{ NODE_ENV: 'production', LOG_LEVEL: 'ERROR' }, 'error'],
      [{ NODE_ENV: 'production', LOG_LEVEL: 'verbose' }, 'info'],
    ])('nivelDeLogs(%j) → %s', (env, esperado) => {
      expect(nivelDeLogs(env)).toBe(esperado)
    })
  })

  describe('formato', () => {
    it('en producción cada línea es JSON, con level como etiqueta y message, y nada por stderr', async () => {
      // Arrange
      const http = await levantar()
      const stderr = jest.spyOn(process.stderr, 'write')

      // Act
      await http.get('/api/prueba')

      // Assert
      expect(lineas().length).toBeGreaterThan(0)
      for (const l of lineas()) {
        expect(['info', 'warn', 'error']).toContain(l.level)
        expect(typeof l.message).toBe('string')
        expect(l.msg).toBeUndefined()
      }
      expect(stderr).not.toHaveBeenCalled()
      stderr.mockRestore()
    })

    it('la línea de cierre del request es error con un 5xx e info con el resto (un 4xx no es warn)', async () => {
      // Arrange
      const http = await levantar()

      // Act
      await http.get('/api/prueba')
      await http.get('/api/error-400')
      await http.get('/api/error-500')

      // Assert
      const cierres = lineas().filter((l) => /^request (completed|errored)$/.test(l.message))
      expect(cierres.map((l) => [l.res.statusCode, l.level])).toEqual([
        [200, 'info'],
        [400, 'info'],
        [500, 'error'],
      ])
    })

    it('la hora sale en ISO y no hay pid ni hostname', async () => {
      // Arrange
      const http = await levantar()

      // Act
      await http.get('/api/prueba')

      // Assert
      for (const l of lineas()) {
        expect(l.time).toMatch(/^[0-9]{4}-[0-9]{2}-[0-9]{2}T/)
        expect(l.pid).toBeUndefined()
        expect(l.hostname).toBeUndefined()
      }
    })

    it.each(['production', 'staging', 'development', 'test', undefined])(
      'con NODE_ENV=%s y sin LOG_PRETTY no hay transporte: JSON por stdout',
      (nodeEnv) => {
        expect(opcionesDePino({ NODE_ENV: nodeEnv })).not.toHaveProperty('transport')
      },
    )

    it('con LOG_PRETTY=true y pino-pretty resoluble usa su transporte, sin importar NODE_ENV', () => {
      expect(opcionesDePino({ NODE_ENV: 'staging', LOG_PRETTY: 'true' }, () => '/pino-pretty')).toMatchObject({
        transport: { target: 'pino-pretty' },
      })
    })

    it.each(['false', '1', '', 'yes'])('LOG_PRETTY=%j no lo pide', (valor) => {
      expect(opcionesDePino({ LOG_PRETTY: valor }, () => '/pino-pretty')).not.toHaveProperty('transport')
    })

    it('con LOG_PRETTY=true y pino-pretty no resoluble no hay transporte, no tira y avisa en JSON por stdout', () => {
      // Arrange
      const escribir = jest.spyOn(process.stdout, 'write').mockImplementation(() => true)
      const noEsta = () => {
        throw new Error("Cannot find module 'pino-pretty'")
      }

      // Act
      const opciones = opcionesDePino({ NODE_ENV: 'staging', LOG_PRETTY: 'true' }, noEsta)

      // Assert
      const salida = escribir.mock.calls.map(([texto]) => String(texto)).join('')
      escribir.mockRestore()
      expect(opciones).not.toHaveProperty('transport')
      expect(JSON.parse(salida)).toMatchObject({ level: 'warn', message: expect.stringContaining('pino-pretty') })
    })

    it('el nivel por defecto con NODE_ENV=staging es debug (solo production da info)', () => {
      expect(nivelDeLogs({ NODE_ENV: 'staging' })).toBe('debug')
      expect(nivelDeLogs({ NODE_ENV: 'production' })).toBe('info')
    })
  })

  describe('la respuesta de error no cambia', () => {
    it.each([
      ['/api/error-400', 400],
      ['/api/error-500', 500],
      ['/api/no-existe', 404],
    ])('%s da el mismo status y body con y sin el módulo de logs', async (ruta, status) => {
      // Arrange
      const sinLogs = await levantar({ NODE_ENV: 'production' }, false)
      const antes = await sinLogs.get(ruta)
      await app.close()
      const conLogs = await levantar()

      // Act
      const despues = await conLogs.get(ruta)

      // Assert
      expect(antes.status).toBe(status)
      expect(despues.status).toBe(status)
      expect(despues.body).toEqual(antes.body)
    })
  })

  describe('producción sin pino-pretty', () => {
    it('la app arranca y loguea con NODE_ENV=production aunque pino-pretty no se pueda resolver', async () => {
      // Arrange: en la imagen de Docker pino-pretty no está instalado (es devDependency)
      jest.resetModules()
      jest.doMock('pino-pretty', () => {
        throw new Error("Cannot find module 'pino-pretty'")
      })
      const http = await levantar({ NODE_ENV: 'production' })

      // Act
      const res = await http.get('/api/prueba')

      // Assert
      expect(res.status).toBe(200)
      expect(lineas().length).toBeGreaterThan(0)
      jest.dontMock('pino-pretty')
    })

    it('la app arranca y loguea con NODE_ENV=staging (el que carga Railway) sin pino-pretty', async () => {
      // Arrange
      jest.resetModules()
      jest.doMock('pino-pretty', () => {
        throw new Error("Cannot find module 'pino-pretty'")
      })
      const http = await levantar({ NODE_ENV: 'staging' })

      // Act
      const res = await http.get('/api/prueba')

      // Assert
      expect(res.status).toBe(200)
      expect(lineas().length).toBeGreaterThan(0)
      jest.dontMock('pino-pretty')
    })
  })
})
