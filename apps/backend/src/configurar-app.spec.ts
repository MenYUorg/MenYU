import * as request from 'supertest'
import { Test } from '@nestjs/testing'
import { NestExpressApplication } from '@nestjs/platform-express'
import { configurarApp, swaggerHabilitado } from './configurar-app'
import { HealthController } from './health/health.controller'
import { HealthService } from './health/health.service'
import { PrismaService } from './prisma/prisma.service'

// La app se arma con configurarApp, la misma función que usa main.ts: el test cubre la configuración real
// (Helmet, CORS, prefijo y Swagger), no una copia.
describe('configurarApp', () => {
  const prisma = { $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]) }
  let app: NestExpressApplication
  const swaggerAntes = process.env.SWAGGER_ENABLED

  const levantar = async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [HealthService, { provide: PrismaService, useValue: prisma }],
    }).compile()
    app = moduleRef.createNestApplication<NestExpressApplication>()
    configurarApp(app)
    await app.init()
  }

  afterEach(async () => {
    await app.close()
    if (swaggerAntes === undefined) delete process.env.SWAGGER_ENABLED
    else process.env.SWAGGER_ENABLED = swaggerAntes
  })

  // B-75 de docs/calidad/revision-bugs: PostgreSQL no acepta el carácter nulo, y en la dirección llegaba hasta la base (500)
  describe('el carácter nulo en la dirección', () => {
    beforeEach(async () => {
      delete process.env.SWAGGER_ENABLED
      await levantar()
    })

    it.each(['/api/menu/%00', '/api/menu/rest-1?buscar=a%00b', '/api/mesas?restauranteId=%00'])('%s responde 400', async (ruta) => {
      const res = await request(app.getHttpServer()).get(ruta)

      expect(res.status).toBe(400)
      expect(res.body.message).toBe('La dirección tiene caracteres no válidos')
    })

    it('una dirección común sigue andando', async () => {
      expect((await request(app.getHttpServer()).get('/health?version=100')).status).toBe(200)
    })
  })

  describe('headers de Helmet', () => {
    beforeEach(async () => {
      delete process.env.SWAGGER_ENABLED
      await levantar()
    })

    it('GET /health sale con los headers de seguridad y sin x-powered-by', async () => {
      // Act
      const res = await request(app.getHttpServer()).get('/health')

      // Assert
      expect(res.status).toBe(200)
      expect(res.headers['x-content-type-options']).toBe('nosniff')
      expect(res.headers['strict-transport-security']).toMatch(/max-age=\d+/)
      expect(res.headers['x-frame-options']).toBe('SAMEORIGIN')
      expect(res.headers['content-security-policy']).toContain("default-src 'self'")
      expect(res.headers['referrer-policy']).toBe('no-referrer')
      expect(res.headers['x-powered-by']).toBeUndefined()
    })

    it('la respuesta de un 404 también lleva los headers: Helmet corre antes que las rutas', async () => {
      // Act
      const res = await request(app.getHttpServer()).get('/api/no-existe')

      // Assert
      expect(res.status).toBe(404)
      expect(res.headers['x-content-type-options']).toBe('nosniff')
    })

    it('Cross-Origin-Resource-Policy es cross-origin: los frontends, en otro origen, leen la API con fetch', async () => {
      // Act
      const res = await request(app.getHttpServer()).get('/health')

      // Assert
      expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin')
    })

    it('Helmet no pisa CORS: un origin permitido recibe access-control-allow-origin y credenciales', async () => {
      // Act
      const res = await request(app.getHttpServer()).get('/health').set('Origin', 'http://localhost:5173')

      // Assert
      expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173')
      expect(res.headers['access-control-allow-credentials']).toBe('true')
    })

    it('un origin que no está permitido no recibe access-control-allow-origin', async () => {
      // Act
      const res = await request(app.getHttpServer()).get('/health').set('Origin', 'https://sitio-ajeno.example')

      // Assert
      expect(res.headers['access-control-allow-origin']).toBeUndefined()
    })

    it('/health queda fuera del prefijo api (GET /api/health no existe)', async () => {
      // Act
      const res = await request(app.getHttpServer()).get('/api/health')

      // Assert
      expect(res.status).toBe(404)
    })
  })

  describe('Swagger', () => {
    it('apagado por defecto: /docs responde 404', async () => {
      // Arrange
      delete process.env.SWAGGER_ENABLED
      await levantar()

      // Act
      const res = await request(app.getHttpServer()).get('/docs')

      // Assert
      expect(res.status).toBe(404)
    })

    it('con SWAGGER_ENABLED=true se monta /docs (y el JSON del contrato)', async () => {
      // Arrange
      process.env.SWAGGER_ENABLED = 'true'
      await levantar()

      // Act
      const docs = await request(app.getHttpServer()).get('/docs')
      const json = await request(app.getHttpServer()).get('/docs-json')

      // Assert
      expect(docs.status).toBe(200)
      expect(json.status).toBe(200)
      expect(json.body.info.title).toBe('MenYu API')
    })

    it('con NODE_ENV=production y sin la variable sigue apagado: no depende de NODE_ENV', async () => {
      // Arrange: con NODE_ENV=production el flag tampoco se mira
      const nodeEnvAntes = process.env.NODE_ENV
      process.env.NODE_ENV = 'production'
      delete process.env.SWAGGER_ENABLED
      await levantar()

      // Act
      const res = await request(app.getHttpServer()).get('/docs')

      // Assert
      process.env.NODE_ENV = nodeEnvAntes
      expect(res.status).toBe(404)
    })
  })
})

describe('swaggerHabilitado', () => {
  it.each([
    [undefined, false],
    ['', false],
    ['false', false],
    ['1', false],
    ['TRUE', false],
    ['true', true],
    [' true ', true],
  ])('SWAGGER_ENABLED=%j → %s (solo "true" lo prende)', (valor, esperado) => {
    expect(swaggerHabilitado({ SWAGGER_ENABLED: valor })).toBe(esperado)
  })
})
