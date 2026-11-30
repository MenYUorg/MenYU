import { randomUUID } from 'crypto'
import { JwtService } from '@nestjs/jwt'
import { PrismaService } from '../prisma/prisma.service'
import { AppE2e, crearAppE2e } from '../test/app-e2e'
import { FixtureDeCaja, marcadorDeLaCorrida } from '../test/fixture-de-caja'

// B-31 de docs/calidad/revision-bugs. El comensal llama al mozo por HTTP contra Postgres: dos toques a la vez dejan un solo
// llamado pendiente, y varias mesas llamando a la vez no se estorban entre sí (cada una bloquea solo su sesión).

describe('Llamados al mozo a la vez (e2e, B-31)', () => {
  let api: AppE2e
  let prisma: PrismaService
  let fx: FixtureDeCaja
  let jwt: JwtService
  let marcaId = ''

  /** Una mesa del restaurante con una sesión activa y el token de un comensal sentado en ella. */
  async function mesaConComensal(restauranteId: string) {
    const mesa = await fx.mesa(restauranteId)
    const sesionId = await fx.sesion(mesa.id)
    const token = jwt.sign({ sub: randomUUID(), tipo: 'cliente', sesionId, mesaId: mesa.id, restauranteId })
    return { sesionId, token }
  }
  type Comensal = Awaited<ReturnType<typeof mesaConComensal>>

  const llamar = (c: Comensal) => api.pedir('post', '/waiter-calls', { token: c.token, body: { sesionId: c.sesionId } })
  const pendientesDe = (sesionId: string) => prisma.llamadoMozo.count({ where: { sesionId, estado: 'pendiente' } })

  beforeAll(async () => {
    api = await crearAppE2e()
    prisma = api.prisma
    jwt = api.obtener(JwtService)
    fx = new FixtureDeCaja(prisma, marcadorDeLaCorrida('llamados'))
    marcaId = await fx.marca()
  })

  afterAll(async () => {
    try {
      if (fx) await fx.limpiar()
    } finally {
      if (api) await api.cerrar()
    }
  })

  it('varios toques a la vez de la misma mesa dejan un solo llamado, y todos responden bien', async () => {
    const rest = await fx.restaurante(marcaId)

    for (let ronda = 0; ronda < 5; ronda++) {
      const comensal = await mesaConComensal(rest)

      const respuestas = await Promise.all(Array.from({ length: 5 }, () => llamar(comensal)))

      expect(respuestas.map((r) => r.status)).toEqual([200, 200, 200, 200, 200])
      expect(await pendientesDe(comensal.sesionId)).toBe(1)
    }
  })

  it('varias mesas que llaman a la vez no chocan entre sí: cada una queda con su llamado', async () => {
    const rest = await fx.restaurante(marcaId)

    for (let ronda = 0; ronda < 5; ronda++) {
      const comensales: Comensal[] = []
      for (let i = 0; i < 6; i++) comensales.push(await mesaConComensal(rest))

      const respuestas = await Promise.all(comensales.map(llamar))

      expect(respuestas.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 200])
      expect(await Promise.all(comensales.map((c) => pendientesDe(c.sesionId)))).toEqual([1, 1, 1, 1, 1, 1])
    }
  })
})
