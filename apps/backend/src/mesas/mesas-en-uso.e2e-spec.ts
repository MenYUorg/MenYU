import { PrismaService } from '../prisma/prisma.service'
import { AppE2e, crearAppE2e } from '../test/app-e2e'
import { FixtureDeCaja, marcadorDeLaCorrida } from '../test/fixture-de-caja'
import { limpiarCartaYSalon } from '../test/limpiar-carta'

// Mesas en uso y locales dados de baja, contra la base (B-68, B-69 y B-82 de docs/calidad/revision-bugs).
describe('Mesas en uso', () => {
  let api: AppE2e
  let prisma: PrismaService
  let fx: FixtureDeCaja

  beforeAll(async () => {
    api = await crearAppE2e()
    prisma = api.prisma
    fx = new FixtureDeCaja(prisma, marcadorDeLaCorrida('mesas-en-uso'))
  })

  afterAll(async () => {
    if (!api) return
    await limpiarCartaYSalon(prisma, fx)
    await api.cerrar()
  })

  async function local() {
    const marca = await fx.marca()
    const owner = await fx.usuario('OWNER', { marcaId: marca })
    const rest = await fx.restaurante(marca)
    const item = await prisma.itemMenu.create({ data: { restauranteId: rest, nombre: 'Pizza', precioBase: 100 } })
    const mesa = await fx.mesa(rest)
    const { qrToken } = await prisma.mesa.findUniqueOrThrow({ where: { id: mesa.id } })
    /** Entra a la mesa escaneando el QR, como un comensal. */
    const sentarse = async () => {
      const res = await api.pedir('post', '/sessions/open', { body: { tableCode: qrToken } })
      const { jwt: token, sesionId } = res.body as { jwt: string; sesionId: string }
      return {
        sesionId,
        pedirPorOrders: () =>
          api.pedir('post', '/orders', { token, body: { items: [{ itemMenuId: item.id, cantidad: 1, modificaciones: [] }] } }),
        pedirPorPedidos: () =>
          api.pedir('post', '/pedidos', { token, body: { sesionId, mesaId: mesa.id, items: [{ itemId: item.id, cantidad: 1 }] } }),
      }
    }
    return { marca, owner, rest, mesa, sentarse }
  }

  describe('borrar una mesa (B-68)', () => {
    it('con una sesión abierta responde 409 y la mesa queda', async () => {
      const l = await local()
      await l.sentarse()

      const res = await api.pedir('delete', `/mesas/${l.mesa.id}`, { usuarioId: l.owner })

      expect(res.status).toBe(409)
      expect(res.body.message).toBe('La mesa tiene gente: cobrala o cerrala antes de borrarla.')
      expect((await prisma.mesa.findUniqueOrThrow({ where: { id: l.mesa.id } })).activo).toBe(true)
    })

    it('con la sesión ya cerrada se borra', async () => {
      const l = await local()
      await fx.sesion(l.mesa.id, { estado: 'cerrada' })

      expect((await api.pedir('delete', `/mesas/${l.mesa.id}`, { usuarioId: l.owner })).status).toBe(204)
    })
  })

  describe('con el local dado de baja y la mesa abierta (B-69)', () => {
    it.each([
      ['el restaurante', async (l: { rest: string }) => prisma.restaurante.update({ where: { id: l.rest }, data: { activo: false } })],
      ['la marca', async (l: { marca: string }) => prisma.marca.update({ where: { id: l.marca }, data: { activo: false } })],
    ])('con %s de baja no entran pedidos nuevos', async (_caso, darDeBaja) => {
      const l = await local()
      const comensal = await l.sentarse()
      expect((await comensal.pedirPorOrders()).status).toBe(201)
      await darDeBaja(l)

      const porOrders = await comensal.pedirPorOrders()
      const porPedidos = await comensal.pedirPorPedidos()

      expect([porOrders.status, porPedidos.status]).toEqual([403, 403])
      expect(porOrders.body.message).toBe('Este restaurante no está disponible')
      expect(await prisma.pedido.count({ where: { sesionId: comensal.sesionId } })).toBe(1)
    })
  })

  describe('asignar una mesa a un mozo (B-82)', () => {
    it('una mesa borrada no se puede asignar', async () => {
      const l = await local()
      const mozo = await fx.mozo(l.rest)
      const borrada = await fx.mesa(l.rest, { activo: false })

      const res = await api.pedir('post', `/mozos/${mozo}/mesas`, { usuarioId: l.owner, body: { mesaId: borrada.id } })

      expect(res.status).toBe(404)
      expect(await prisma.mozoMesa.count({ where: { mozoId: mozo } })).toBe(0)
    })

    it('a un mozo dado de baja tampoco', async () => {
      const l = await local()
      const mozo = await fx.mozo(l.rest, { activo: false })

      const res = await api.pedir('post', `/mozos/${mozo}/mesas`, { usuarioId: l.owner, body: { mesaId: l.mesa.id } })

      expect(res.status).toBe(400)
      expect(await prisma.mozoMesa.count({ where: { mozoId: mozo } })).toBe(0)
    })
  })
})
