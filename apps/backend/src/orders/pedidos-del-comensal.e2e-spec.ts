import { randomUUID } from 'crypto'
import { JwtService } from '@nestjs/jwt'
import { sumarMontos, totalDeItems } from '../common/montos'
import { PrismaService } from '../prisma/prisma.service'
import { AppE2e, crearAppE2e } from '../test/app-e2e'
import { FixtureDeCaja, marcadorDeLaCorrida } from '../test/fixture-de-caja'

// Los pedidos del comensal por HTTP contra Postgres, con el ValidationPipe y los guards reales (test/app-e2e.ts). Lo que
// cubre (B-08, B-13, B-14, B-15 y B-19 de docs/calidad/revision-bugs):
// - POST /orders (el que usa web-cliente) y POST /pedidos validan las modificaciones contra el ingrediente de ESE plato;
// - un plato no disponible no se pide; las cantidades absurdas, los pedidos vacíos y las modificaciones repetidas son 400;
// - quitar un ingrediente no cambia el precio (POST /pedidos lo restaba y podía dejarlo negativo);
// - un pedido que entra mientras el salón cobra la mesa no queda sin cobrar.

describe('Pedidos del comensal contra Postgres (e2e)', () => {
  let api: AppE2e
  let prisma: PrismaService
  let fx: FixtureDeCaja
  let jwt: JwtService
  let marcaId = ''
  let owner = ''
  const clientes: string[] = []

  /** Un restaurante con una mesa con sesión activa, un comensal con su token, un plato con un queso y otro plato sin nada. */
  async function mesaConComensal() {
    const rest = await fx.restaurante(marcaId)
    const mesa = await fx.mesa(rest)
    const sesion = await fx.sesion(mesa.id)
    const cliente = await prisma.cliente.create({ data: { nombre: 'Comensal e2e' } })
    clientes.push(cliente.id)
    const token = jwt.sign({ sub: cliente.id, tipo: 'cliente', sesionId: sesion, mesaId: mesa.id, restauranteId: rest })

    const plato = await prisma.itemMenu.create({ data: { restauranteId: rest, nombre: 'Hamburguesa e2e', precioBase: 2000.5 } })
    const otroPlato = await prisma.itemMenu.create({ data: { restauranteId: rest, nombre: 'Ensalada e2e', precioBase: 900 } })
    const queso = await prisma.ingrediente.create({ data: { restauranteId: rest, nombre: 'Queso e2e' } })
    const conQueso = await prisma.itemIngrediente.create({
      data: {
        itemId: plato.id,
        ingredienteId: queso.id,
        esOriginal: true,
        cantidad: 1,
        esRemovible: true,
        esAgregable: true,
        precioExtra: 150.25,
        cantidadMin: 0,
        cantidadMax: 3,
      },
    })
    return { rest, mesa, sesion, token, plato, otroPlato, quesoId: conQueso.id }
  }
  type Mundo = Awaited<ReturnType<typeof mesaConComensal>>

  const pedirOrden = (m: Mundo, items: object[]) => api.pedir('post', '/orders', { token: m.token, body: { items } })
  const lineaOrden = (platoId: string, modificaciones: object[] = [], cantidad = 1) => ({ itemMenuId: platoId, cantidad, modificaciones })
  const pedidosDe = (sesionId: string) => prisma.pedido.count({ where: { sesionId } })
  const preciosDe = async (sesionId: string) =>
    (await prisma.pedidoItem.findMany({ where: { pedido: { sesionId } }, select: { precioUnitario: true } })).map((i) => i.precioUnitario.toString())

  beforeAll(async () => {
    api = await crearAppE2e()
    prisma = api.prisma
    jwt = api.obtener(JwtService)
    fx = new FixtureDeCaja(prisma, marcadorDeLaCorrida('pedidos'))
    marcaId = await fx.marca()
    owner = await fx.usuario('OWNER', { marcaId })
  })

  afterAll(async () => {
    try {
      if (fx) {
        // Lo que el fixture no conoce: las modificaciones, los ingredientes y los comensales de esta corrida
        const deLaCorrida = { restaurante: { marca: { slug: { startsWith: fx.marcador } } } }
        await prisma.pedidoItemMod.deleteMany({ where: { pedidoItem: { pedido: { mesa: deLaCorrida } } } })
        await prisma.itemIngrediente.deleteMany({ where: { item: deLaCorrida } })
        await prisma.ingrediente.deleteMany({ where: deLaCorrida })
        await fx.limpiar()
      }
      await prisma.cliente.deleteMany({ where: { id: { in: clientes } } })
    } finally {
      if (api) await api.cerrar()
    }
  })

  describe('POST /orders (web-cliente)', () => {
    it('un extra agregado se suma a precio normal, con centavos exactos', async () => {
      const m = await mesaConComensal()

      const res = await pedirOrden(m, [lineaOrden(m.plato.id, [{ itemIngredienteId: m.quesoId, accion: 'agregar', cantidad: 2 }])])

      expect(res.status).toBe(201)
      expect(await preciosDe(m.sesion)).toEqual(['2301']) // 2000,50 + 150,25 × 2
    })

    it('quitar un ingrediente no cambia el precio', async () => {
      const m = await mesaConComensal()

      const res = await pedirOrden(m, [lineaOrden(m.plato.id, [{ itemIngredienteId: m.quesoId, accion: 'quitar', cantidad: 1 }])])

      expect(res.status).toBe(201)
      expect(await preciosDe(m.sesion)).toEqual(['2000.5'])
    })

    it('B-14: un ingrediente de OTRO plato no se cuela: 400 y no queda ni el pedido', async () => {
      const m = await mesaConComensal()

      const res = await pedirOrden(m, [lineaOrden(m.otroPlato.id, [{ itemIngredienteId: m.quesoId, accion: 'agregar', cantidad: 3 }])])

      expect(res.status).toBe(400)
      expect(await pedidosDe(m.sesion)).toBe(0)
    })

    it('B-14: un ingrediente que no existe es 400 (antes, la clave foránea lo hacía un 500)', async () => {
      const m = await mesaConComensal()

      const res = await pedirOrden(m, [lineaOrden(m.plato.id, [{ itemIngredienteId: randomUUID(), accion: 'agregar', cantidad: 1 }])])

      expect(res.status).toBe(400)
    })

    it.each([
      ['más que el máximo del ingrediente (3)', { accion: 'agregar', cantidad: 4 }],
      ['0 unidades', { accion: 'agregar', cantidad: 0 }],
      ['unidades con decimales', { accion: 'agregar', cantidad: 1.5 }],
      ['quitar más de una unidad', { accion: 'quitar', cantidad: 5 }],
    ])('B-14/B-19: agregar o quitar %s es 400', async (_caso, mod) => {
      const m = await mesaConComensal()

      const res = await pedirOrden(m, [lineaOrden(m.plato.id, [{ itemIngredienteId: m.quesoId, ...mod }])])

      expect(res.status).toBe(400)
      expect(await pedidosDe(m.sesion)).toBe(0)
    })

    it('B-19: el mismo ingrediente dos veces en un plato es 400 (antes chocaba con la clave primaria y daba 500)', async () => {
      const m = await mesaConComensal()

      const res = await pedirOrden(m, [
        lineaOrden(m.plato.id, [
          { itemIngredienteId: m.quesoId, accion: 'agregar', cantidad: 1 },
          { itemIngredienteId: m.quesoId, accion: 'quitar', cantidad: 1 },
        ]),
      ])

      expect(res.status).toBe(400)
    })

    it.each([
      ['un pedido sin platos', () => [] as object[]],
      ['una cantidad de 1.5', (m: Mundo) => [lineaOrden(m.plato.id, [], 1.5)]],
      ['una cantidad de 100 (el tope por línea es 99)', (m: Mundo) => [lineaOrden(m.plato.id, [], 100)]],
      ['una cantidad de 0', (m: Mundo) => [lineaOrden(m.plato.id, [], 0)]],
    ])('B-19: %s es 400 y no llega a la cocina', async (_caso, armar) => {
      const m = await mesaConComensal()

      const res = await pedirOrden(m, armar(m))

      expect(res.status).toBe(400)
      expect(await pedidosDe(m.sesion)).toBe(0)
    })

    it('B-19: una nota de más de 500 caracteres es 400', async () => {
      const m = await mesaConComensal()

      const res = await pedirOrden(m, [{ ...lineaOrden(m.plato.id), nota: 'x'.repeat(501) }])

      expect(res.status).toBe(400)
    })

    it('B-13: un plato dado de baja (no disponible) no se puede pedir con un carrito viejo', async () => {
      const m = await mesaConComensal()
      await prisma.itemMenu.update({ where: { id: m.plato.id }, data: { disponible: false } })

      const res = await pedirOrden(m, [lineaOrden(m.plato.id)])

      expect(res.status).toBe(404)
      expect(await pedidosDe(m.sesion)).toBe(0)
    })

    it('una sesión cerrada no recibe pedidos', async () => {
      const m = await mesaConComensal()
      await prisma.sesionMesa.update({ where: { id: m.sesion }, data: { estado: 'cerrada', cerradaEn: new Date() } })

      const res = await pedirOrden(m, [lineaOrden(m.plato.id)])

      expect(res.status).toBe(400)
      expect(await pedidosDe(m.sesion)).toBe(0)
    })
  })

  describe('POST /pedidos (el endpoint anterior del comensal)', () => {
    const pedirPedido = (m: Mundo, mods: object[], cantidad = 1) =>
      api.pedir('post', '/pedidos', {
        token: m.token,
        body: { sesionId: m.sesion, mesaId: m.mesa.id, items: [{ itemId: m.plato.id, cantidad, mods }] },
      })

    it('B-08: quitar con una cantidad enorme ya no deja un precio negativo: es 400 y no se crea nada', async () => {
      const m = await mesaConComensal()

      for (const cantidad of [1000, 50, 2]) {
        const res = await pedirPedido(m, [{ itemIngredienteId: m.quesoId, accion: 'QUITAR', cantidad }])
        expect(res.status).toBe(400)
      }
      expect(await pedidosDe(m.sesion)).toBe(0)
    })

    it('B-08: quitar un ingrediente (de a una unidad) no cambia el precio', async () => {
      const m = await mesaConComensal()

      const res = await pedirPedido(m, [{ itemIngredienteId: m.quesoId, accion: 'QUITAR', cantidad: 1 }])

      expect(res.status).toBe(201)
      expect(await preciosDe(m.sesion)).toEqual(['2000.5'])
    })

    it('un plato no disponible no se pide por este camino tampoco', async () => {
      const m = await mesaConComensal()
      await prisma.itemMenu.update({ where: { id: m.plato.id }, data: { disponible: false } })

      const res = await pedirPedido(m, [])

      expect(res.status).toBe(404)
    })
  })

  describe('B-15: un pedido que entra mientras el salón cobra la mesa', () => {
    const RONDAS = Number(process.env.E2E_RONDAS ?? 12)

    it('si la mesa queda cerrada, todo lo que se pidió está cobrado (nada llega a cocina sin cobrarse)', async () => {
      const rest = await fx.restaurante(marcaId)
      const mozo = await fx.personalConPerfil('MOZO', rest, { nombre: 'Ana' })
      await fx.turnoAbierto(rest, owner, [await fx.caja(rest)])
      const plato = await prisma.itemMenu.create({ data: { restauranteId: rest, nombre: 'Plato e2e', precioBase: 500 } })
      let cierres = 0
      let pedidosRechazados = 0
      let pedidosConfirmados = 0

      for (let ronda = 0; ronda < RONDAS; ronda++) {
        const mesa = await fx.mesa(rest)
        const sesion = await fx.sesion(mesa.id)
        await fx.consumo(sesion, mesa.id, rest, 1000)
        const cliente = await prisma.cliente.create({ data: { nombre: 'Comensal e2e' } })
        clientes.push(cliente.id)
        const token = jwt.sign({ sub: cliente.id, tipo: 'cliente', sesionId: sesion, mesaId: mesa.id, restauranteId: rest })

        const [cobro, pedido] = await Promise.all([
          api.pedir('patch', `/sessions/${sesion}/cobro`, { usuarioId: mozo.usuarioId, body: { metodoPago: 'efectivo' } }),
          api.pedir('post', '/orders', { token, body: { items: [lineaOrden(plato.id, [], 2)] } }),
        ])

        // El cobro cierra la mesa (200), o choca con el pedido y falla de forma controlada; el pedido entra (201) o la mesa
        // ya estaba cerrada (400). Un 500 sería un error o un deadlock que no hay que esconder.
        expect([200, 400, 409]).toContain(cobro.status)
        expect([201, 400]).toContain(pedido.status)
        if (pedido.status === 201) pedidosConfirmados++
        else pedidosRechazados++

        const sesionFinal = await prisma.sesionMesa.findUniqueOrThrow({ where: { id: sesion } })
        const items = (await prisma.pedidoItem.findMany({ where: { pedido: { sesionId: sesion } } }))
        const pagos = await prisma.pago.findMany({ where: { sesionId: sesion, estado: 'aprobado' } })
        if (sesionFinal.estado === 'cerrada') {
          cierres++
          // La invariante: una mesa cerrada por un cobro tiene cobrado todo lo que se pidió, también el pedido que entró justo
          expect(sumarMontos(pagos.map((p) => p.monto))).toBeGreaterThanOrEqual(totalDeItems(items))
        }
      }

      // La invariante de arriba solo se mira en las mesas que el cobro cerró: tiene que haber alguna, si no el test no probó nada
      expect(cierres).toBeGreaterThan(0)
      console.log(`[B-15] ${RONDAS} rondas: ${cierres} mesas cerradas, ${pedidosConfirmados} pedidos confirmados, ${pedidosRechazados} rechazados`)
    })
  })
})
