import 'reflect-metadata'
import { randomUUID } from 'crypto'
import { JwtService } from '@nestjs/jwt'
import { AppE2e, crearAppE2e } from '../test/app-e2e'
import { SessionJwtPayload } from '../auth/guards/session-auth.guard'

// Los dos bodies de comensal de payments.controller.ts (`solicitar-efectivo` y `mercadopago/crear-preferencia`)
// llevan solo `sesionId`. El SessionAuthGuard compara `body.sesionId` con la sesión del token solo si viene
// definido: sin él pasa, y lo que decide el resultado es la validación del body (SesionIdDto).
// El guard corre antes que el pipe: un `sesionId` ajeno es 403 del guard, no 400 (que no sea UUID se cubre en
// sesion-id.dto.spec.ts, porque por HTTP un token de mesa de verdad siempre trae un UUID).
const RUTAS = ['/payments/solicitar-efectivo', '/payments/mercadopago/crear-preferencia']

describe.each(RUTAS)('POST %s con la app entera', (ruta) => {
  let app: AppE2e
  let jwt: JwtService

  const tokenDe = (sesionId: string) => {
    const payload: SessionJwtPayload = {
      sub: randomUUID(),
      tipo: 'cliente',
      sesionId,
      mesaId: randomUUID(),
      restauranteId: randomUUID(),
    }
    return jwt.sign(payload)
  }

  const pedir = (sesionDelToken: string, body: object) =>
    app.pedir('post', ruta, { token: tokenDe(sesionDelToken), body })

  beforeAll(async () => {
    app = await crearAppE2e()
    jwt = app.obtener(JwtService)
  })

  afterAll(async () => {
    await app.cerrar()
  })

  it('sin sesionId en el body responde 400 (antes llegaba undefined a Prisma y daba 500)', async () => {
    // Arrange
    const sesionId = randomUUID()

    // Act
    const res = await pedir(sesionId, {})

    // Assert
    expect(res.status).toBe(400)
  })

  it('con un sesionId que no es texto sigue siendo 403 del guard: el pipe ni corre', async () => {
    // Act
    const res = await pedir(randomUUID(), { sesionId: 123 })

    // Assert
    expect(res.status).toBe(403)
  })

  it('con el sesionId de otra sesión sigue siendo 403 del guard', async () => {
    // Act
    const res = await pedir(randomUUID(), { sesionId: randomUUID() })

    // Assert
    expect(res.status).toBe(403)
  })

  it('con su propio sesionId (UUID) pasa la validación y llega al service: 404 si la sesión no existe', async () => {
    // Arrange
    const sesionId = randomUUID()

    // Act
    const res = await pedir(sesionId, { sesionId })

    // Assert
    expect(res.status).toBe(404)
  })
})
