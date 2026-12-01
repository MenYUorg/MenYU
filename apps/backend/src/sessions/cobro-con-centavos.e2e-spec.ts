import { ESTADO_PAGO_APROBADO } from '../common/estado-pago.constant'
import { PrismaService } from '../prisma/prisma.service'
import { AppE2e, crearAppE2e } from '../test/app-e2e'
import { FixtureDeCaja, marcadorDeLaCorrida } from '../test/fixture-de-caja'

// B-09 de docs/calidad/revision-bugs. El total de una mesa se sumaba con `number`: 2500,15 × 3 daba 7500.450000000001, más
// que el 7500,45 que queda guardado como pago (Decimal(10,2)). Una mesa pagada completa no se cerraba, y quedaba un saldo
// fantasma de ~1e-12. Acá, el cobro del salón por HTTP contra Postgres, con precios con centavos.

describe('Cobro de una mesa con precios con centavos (e2e, B-09)', () => {
  let api: AppE2e
  let prisma: PrismaService
  let fx: FixtureDeCaja
  let marcaId = ''
  let owner = ''

  /** Un restaurante con un mozo, un turno con una caja abierta, y una mesa con una sesión activa que consumió `lineas`. */
  async function mesaConConsumo(lineas: { precio: number; cantidad: number }[]) {
    const rest = await fx.restaurante(marcaId)
    const mozo = await fx.personalConPerfil('MOZO', rest, { nombre: 'Ana' })
    await fx.turnoAbierto(rest, owner, [await fx.caja(rest)])
    const mesa = await fx.mesa(rest)
    const sesion = await fx.sesion(mesa.id)
    for (const { precio, cantidad } of lineas) {
      const item = await prisma.itemMenu.create({ data: { restauranteId: rest, nombre: 'Plato e2e', precioBase: precio } })
      await prisma.pedido.create({
        data: { sesionId: sesion, mesaId: mesa.id, items: { create: [{ itemId: item.id, cantidad, precioUnitario: precio }] } },
      })
    }
    return { mozo, sesion }
  }

  const cobrar = (usuarioId: string, sesionId: string, body: object = {}) =>
    api.pedir('patch', `/sessions/${sesionId}/cobro`, { usuarioId, body: { metodoPago: 'efectivo', ...body } })
  const estadoDeLaSesion = async (sesionId: string) => (await prisma.sesionMesa.findUniqueOrThrow({ where: { id: sesionId } })).estado
  const aprobados = (sesionId: string) => prisma.pago.findMany({ where: { sesionId, estado: ESTADO_PAGO_APROBADO } })

  beforeAll(async () => {
    api = await crearAppE2e()
    prisma = api.prisma
    fx = new FixtureDeCaja(prisma, marcadorDeLaCorrida('centavos'))
    marcaId = await fx.marca()
    owner = await fx.usuario('OWNER', { marcaId })
  })

  afterAll(async () => {
    try {
      if (fx) await fx.limpiar()
    } finally {
      if (api) await api.cerrar()
    }
  })

  it('2500,15 × 3: el cobro del salón cubre el total exacto y cierra la mesa', async () => {
    const { mozo, sesion } = await mesaConConsumo([{ precio: 2500.15, cantidad: 3 }])

    const res = await cobrar(mozo.usuarioId, sesion)

    expect(res.status).toBe(200)
    const pagos = await aprobados(sesion)
    expect(pagos.map((p) => p.monto.toString())).toEqual(['7500.45'])
    expect(await estadoDeLaSesion(sesion)).toBe('cerrada')
  })

  it('con varios platos con centavos, también cierra, y un segundo cobro responde "ya está completamente pagada"', async () => {
    const { mozo, sesion } = await mesaConConsumo([
      { precio: 1234.56, cantidad: 3 },
      { precio: 999.99, cantidad: 7 },
      { precio: 0.1, cantidad: 3 },
    ])

    const primero = await cobrar(mozo.usuarioId, sesion)
    expect(primero.status).toBe(200)
    expect(await estadoDeLaSesion(sesion)).toBe('cerrada')

    const segundo = await cobrar(mozo.usuarioId, sesion)
    expect(segundo.status).toBe(400)
  })

  it('el detalle de la mesa muestra el total exacto, sin decimales de más', async () => {
    const { mozo, sesion } = await mesaConConsumo([{ precio: 2500.15, cantidad: 3 }])
    const { mesaId } = await prisma.sesionMesa.findUniqueOrThrow({ where: { id: sesion }, select: { mesaId: true } })

    const res = await api.pedir('get', `/sessions/mesa/${mesaId}/activa`, { usuarioId: mozo.usuarioId })

    expect(res.status).toBe(200)
    expect(res.body.totalAcumulado).toBe(7500.45)
  })
})
