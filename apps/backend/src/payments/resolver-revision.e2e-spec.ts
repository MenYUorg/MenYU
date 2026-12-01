import { ESTADO_PAGO_APROBADO, ESTADO_PAGO_CANCELADO } from '../common/estado-pago.constant'
import {
  MOTIVO_REVISION_APROBADO_SIN_TURNO,
  MOTIVO_REVISION_APROBADO_SOBRE_CANCELADO,
} from '../common/motivo-revision.constant'
import { PrismaService } from '../prisma/prisma.service'
import { AppE2e, crearAppE2e } from '../test/app-e2e'
import { FixtureDeCaja, marcadorDeLaCorrida } from '../test/fixture-de-caja'

// Resolver un pago para revisión (PR 2) por HTTP contra Postgres: los roles, el aislamiento entre restaurantes, que el listado
// no traiga los resueltos y que dos resoluciones simultáneas dejen una sola ganadora.

describe('Resolver pagos para revisión contra Postgres (e2e)', () => {
  let api: AppE2e
  let prisma: PrismaService
  let fx: FixtureDeCaja
  let marcaId = ''
  let rest = ''
  let owner = ''
  let gerente = ''
  let mozo = ''
  let ownerDeOtraMarca = ''
  let sesion = ''

  beforeAll(async () => {
    api = await crearAppE2e()
    prisma = api.prisma
    fx = new FixtureDeCaja(prisma, marcadorDeLaCorrida('resolver-revision'))
    marcaId = await fx.marca()
    rest = await fx.restaurante(marcaId)
    owner = await fx.usuario('OWNER', { marcaId })
    gerente = await fx.usuario('GERENTE', { restauranteId: rest })
    mozo = await fx.usuario('MOZO', { restauranteId: rest })
    ownerDeOtraMarca = await fx.usuario('OWNER', { marcaId: await fx.marca('E2E Otra marca') })
    const mesa = await fx.mesa(rest)
    sesion = await fx.sesion(mesa.id)
  })

  afterAll(async () => {
    try {
      if (fx) await fx.limpiar()
    } finally {
      if (api) await api.cerrar()
    }
  })

  /** Un pago de Mercado Pago marcado para revisión, como lo deja el webhook. */
  const marcado = async (motivo: string = MOTIVO_REVISION_APROBADO_SOBRE_CANCELADO) =>
    (
      await prisma.pago.create({
        data: {
          sesionId: sesion,
          monto: 1000,
          metodo: 'mercadopago',
          estado: ESTADO_PAGO_CANCELADO,
          referenciaExterna: 'mp-123',
          requiereRevision: true,
          motivoRevision: motivo,
        },
      })
    ).id

  const resolver = (pagoId: string, usuarioId: string, body: object = { restauranteId: rest }) =>
    api.pedir('post', `/payments/${pagoId}/resolver-revision`, { usuarioId, body })
  const lista = async () =>
    (await api.pedir('get', '/payments/requieren-revision', { usuarioId: owner, query: { restauranteId: rest } })).body as { pagoId: string }[]
  const pagoEnLaBase = (id: string) => prisma.pago.findUniqueOrThrow({ where: { id } })

  it('1. el OWNER lo resuelve: queda quién, cuándo y la nota; sale de la lista; requiereRevision y el resto del pago no cambian', async () => {
    const id = await marcado()
    expect((await lista()).map((p) => p.pagoId)).toContain(id)

    const res = await resolver(id, owner, { restauranteId: rest, nota: '  Devolví la plata desde Mercado Pago  ' })

    expect([res.status, res.body]).toEqual([200, { ok: true }])
    const pago = await pagoEnLaBase(id)
    expect(pago).toMatchObject({
      revisionResueltaPorUsuarioId: owner,
      revisionNota: 'Devolví la plata desde Mercado Pago',
      requiereRevision: true,
      motivoRevision: MOTIVO_REVISION_APROBADO_SOBRE_CANCELADO,
      estado: ESTADO_PAGO_CANCELADO,
      referenciaExterna: 'mp-123',
    })
    expect(pago.revisionResueltaEn).toBeInstanceOf(Date)
    expect((await lista()).map((p) => p.pagoId)).not.toContain(id)
  })

  it('2. el GERENTE también puede, sin nota', async () => {
    const id = await marcado(MOTIVO_REVISION_APROBADO_SIN_TURNO)

    const res = await resolver(id, gerente)

    expect(res.status).toBe(200)
    expect(await pagoEnLaBase(id)).toMatchObject({ revisionResueltaPorUsuarioId: gerente, revisionNota: null })
  })

  it('3. resolverlo otra vez da 409 y no pisa quién ni la nota', async () => {
    const id = await marcado()
    await resolver(id, owner, { restauranteId: rest, nota: 'la primera' })

    const segunda = await resolver(id, gerente, { restauranteId: rest, nota: 'la segunda' })

    expect(segunda.status).toBe(409)
    expect(segunda.body.message).toBe('Este pago ya estaba resuelto')
    expect(await pagoEnLaBase(id)).toMatchObject({ revisionResueltaPorUsuarioId: owner, revisionNota: 'la primera' })
  })

  it('4. un pago que no estaba marcado para revisión da 409 y no se toca', async () => {
    const id = (
      await prisma.pago.create({
        data: { sesionId: sesion, monto: 500, metodo: 'efectivo', estado: ESTADO_PAGO_APROBADO, requiereRevision: false },
      })
    ).id

    const res = await resolver(id, owner)

    expect(res.status).toBe(409)
    expect(res.body.message).toBe('Este pago no estaba marcado para revisión')
    expect((await pagoEnLaBase(id)).revisionResueltaEn).toBeNull()
  })

  it('5. el MOZO y el OWNER de otra marca reciben 403 y no se escribe nada', async () => {
    const id = await marcado()

    const deMozo = await resolver(id, mozo)
    const deOtraMarca = await resolver(id, ownerDeOtraMarca)

    expect([deMozo.status, deOtraMarca.status]).toEqual([403, 403])
    expect((await pagoEnLaBase(id)).revisionResueltaEn).toBeNull()
  })

  it('6. un pago de otro restaurante, indicando el propio: 404 y no se toca (el rol no alcanza para tocar pagos ajenos)', async () => {
    const otroRest = await fx.restaurante(marcaId)
    const mesaAjena = await fx.mesa(otroRest)
    const sesionAjena = await fx.sesion(mesaAjena.id)
    const ajeno = (
      await prisma.pago.create({
        data: { sesionId: sesionAjena, monto: 700, metodo: 'mercadopago', estado: ESTADO_PAGO_CANCELADO, requiereRevision: true, motivoRevision: MOTIVO_REVISION_APROBADO_SOBRE_CANCELADO },
      })
    ).id

    const res = await resolver(ajeno, owner, { restauranteId: rest })

    expect(res.status).toBe(404)
    expect((await pagoEnLaBase(ajeno)).revisionResueltaEn).toBeNull()
  })

  it('7. dos resoluciones simultáneas: una gana (200) y la otra recibe 409; queda quien ganó', async () => {
    const id = await marcado()

    const [a, b] = await Promise.all([
      resolver(id, owner, { restauranteId: rest, nota: 'del owner' }),
      resolver(id, gerente, { restauranteId: rest, nota: 'del gerente' }),
    ])

    expect([a.status, b.status].sort()).toEqual([200, 409])
    const pago = await pagoEnLaBase(id)
    const ganador = a.status === 200 ? { usuario: owner, nota: 'del owner' } : { usuario: gerente, nota: 'del gerente' }
    expect(pago).toMatchObject({ revisionResueltaPorUsuarioId: ganador.usuario, revisionNota: ganador.nota })
  })

  it('8. una nota de más de 500 caracteres da 400 y no resuelve', async () => {
    const id = await marcado()

    const res = await resolver(id, owner, { restauranteId: rest, nota: 'x'.repeat(501) })

    expect(res.status).toBe(400)
    expect((await pagoEnLaBase(id)).revisionResueltaEn).toBeNull()
  })

  it('9. la lista solo trae los no resueltos de ese restaurante', async () => {
    const pendiente = await marcado()
    const resuelto = await marcado()
    await resolver(resuelto, owner)

    const ids = (await lista()).map((p) => p.pagoId)

    expect(ids).toContain(pendiente)
    expect(ids).not.toContain(resuelto)
  })
})
