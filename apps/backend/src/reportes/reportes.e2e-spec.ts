import { randomUUID } from 'crypto'
import { PrismaService } from '../prisma/prisma.service'
import { AppE2e, crearAppE2e } from '../test/app-e2e'
import { FixtureDeCaja, marcadorDeLaCorrida } from '../test/fixture-de-caja'
import { limpiarCartaYSalon } from '../test/limpiar-carta'

// Los reportes y los listados por día, contra la base (B-62, B-63 y B-75 de docs/calidad/revision-bugs). El servidor
// corre en UTC (Railway, el CI y jest.e2e.config.js): el día que cuenta es el de Argentina, que empieza a las 03:00 UTC.

const DIA = '2026-11-20'
/** Una hora de Argentina de un día, como instante. */
const ar = (dia: string, hora: string) => new Date(`${dia}T${hora}:00.000-03:00`)

const HOY = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10)
const INICIO_DE_HOY = ar(HOY, '00:00')
const ANOCHE = new Date(INICIO_DE_HOY.getTime() - 30 * 60 * 1000) // 23:30 de ayer
const HOY_TEMPRANO = new Date(INICIO_DE_HOY.getTime() + 30 * 60 * 1000) // 00:30 de hoy

describe('Reportes y listados por día', () => {
  let api: AppE2e
  let prisma: PrismaService
  let fx: FixtureDeCaja
  let owner = ''

  beforeAll(async () => {
    api = await crearAppE2e()
    prisma = api.prisma
    fx = new FixtureDeCaja(prisma, marcadorDeLaCorrida('reportes'))
  })

  afterAll(async () => {
    if (!api) return
    await limpiarCartaYSalon(prisma, fx)
    await api.cerrar()
  })

  /** Un restaurante con su dueño, y cómo cargarle pedidos con la fecha que haga falta. */
  async function local() {
    const marca = await fx.marca()
    owner = await fx.usuario('OWNER', { marcaId: marca })
    const rest = await fx.restaurante(marca)
    const plato = async (nombre: string, precioBase: number) =>
      (await prisma.itemMenu.create({ data: { restauranteId: rest, nombre, precioBase } })).id
    const pedido = async (
      sesionId: string,
      mesaId: string,
      createdAt: Date,
      lineas: { itemId: string; cantidad: number; cantidadEditada?: number; precioUnitario: number }[],
      estado = 'pendiente',
    ) => (await prisma.pedido.create({ data: { sesionId, mesaId, createdAt, estado, items: { create: lineas } } })).id
    const mesaConSesion = async (cerradaEn: Date) => {
      const mesa = await fx.mesa(rest)
      const sesion = await prisma.sesionMesa.create({
        data: { mesaId: mesa.id, codigoSesion: `${fx.marcador}${randomUUID().slice(0, 8)}`, estado: 'cerrada', cerradaEn },
      })
      return { mesaId: mesa.id, sesionId: sesion.id }
    }
    return { rest, owner, plato, pedido, mesaConSesion }
  }

  const pedir = (ruta: string, query: Record<string, string>) => api.pedir('get', ruta, { usuarioId: owner, query })

  describe('los reportes cuentan lo pedido: sin lo anulado y con las correcciones del mozo (B-62)', () => {
    let rest = ''
    let query: Record<string, string>

    beforeAll(async () => {
      const l = await local()
      rest = l.rest
      query = { restauranteId: rest, desde: DIA, hasta: DIA }
      const cena = await l.plato('Cena', 1000)
      const anulado = await l.plato('Anulado', 5000)
      const hoy = await l.mesaConSesion(ar(DIA, '23:00'))
      await l.pedido(hoy.sesionId, hoy.mesaId, ar(DIA, '22:30'), [{ itemId: cena, cantidad: 1, precioUnitario: 1000 }])
      await l.pedido(hoy.sesionId, hoy.mesaId, ar(DIA, '13:00'), [{ itemId: anulado, cantidad: 3, precioUnitario: 5000 }], 'cancelado')
      await l.pedido(hoy.sesionId, hoy.mesaId, ar(DIA, '13:30'), [{ itemId: cena, cantidad: 5, cantidadEditada: 1, precioUnitario: 1000 }])
      await l.pedido(hoy.sesionId, hoy.mesaId, ar(DIA, '14:00'), [{ itemId: anulado, cantidad: 2, cantidadEditada: 0, precioUnitario: 5000 }], 'anulado')
      // Una mesa de la noche anterior: no es de este día
      const ayer = await l.mesaConSesion(ar('2026-11-19', '23:45'))
      await l.pedido(ayer.sesionId, ayer.mesaId, ar('2026-11-19', '23:00'), [{ itemId: cena, cantidad: 10, precioUnitario: 1000 }])
    })

    it('el total, los pedidos, las mesas y el ticket promedio', async () => {
      const res = await pedir('/reportes/ventas-hoy', query)

      expect(res.body).toEqual({ total: 2000, cantidadPedidos: 2, ticketPromedio: 2000, cantidadSesiones: 1 })
    })

    it('por hora, en hora de Argentina', async () => {
      const res = await pedir('/reportes/ventas-por-hora', query)

      expect(res.body).toEqual([
        { hora: 13, total: 1000 },
        { hora: 22, total: 1000 },
      ])
    })

    it('por día', async () => {
      const res = await pedir('/reportes/ventas-por-dia', query)

      expect(res.body).toEqual([{ fecha: DIA, total: 2000, pedidos: 2 }])
    })

    it('los más vendidos no incluyen un plato anulado', async () => {
      const res = await pedir('/reportes/top-items', query)

      expect(res.body.map((i: { nombre: string; cantidad: number; total: number }) => [i.nombre, i.cantidad, i.total])).toEqual([
        ['Cena', 2, 2000],
      ])
    })

    it('el día siguiente no trae la cena de las 22:30', async () => {
      const res = await pedir('/reportes/ventas-hoy', { restauranteId: rest, desde: '2026-11-21', hasta: '2026-11-21' })

      expect(res.body).toMatchObject({ total: 0, cantidadPedidos: 0, cantidadSesiones: 0 })
    })
  })

  describe('los listados por día usan el día de Argentina (B-63)', () => {
    it('la auditoría y el historial de mesas incluyen lo de la noche', async () => {
      const l = await local()
      const plato = await l.plato('Plato', 100)
      const mesa = await l.mesaConSesion(ar(DIA, '23:00'))
      const pedido = await l.pedido(mesa.sesionId, mesa.mesaId, ar(DIA, '22:30'), [{ itemId: plato, cantidad: 1, precioUnitario: 100 }])
      await prisma.pedidoEdicion.create({ data: { pedidoId: pedido, justificacion: 'de noche', creadoEn: ar(DIA, '22:45') } })
      const delDia = { restauranteId: l.rest, desde: DIA, hasta: DIA }
      const delSiguiente = { restauranteId: l.rest, desde: '2026-11-21', hasta: '2026-11-21' }

      expect((await pedir('/pedidos/auditoria', delDia)).body).toHaveLength(1)
      expect((await pedir('/pedidos/auditoria', delSiguiente)).body).toHaveLength(0)
      expect((await pedir('/sessions/historial', delDia)).body).toHaveLength(1)
      expect((await pedir('/sessions/historial', delSiguiente)).body).toHaveLength(0)
    })

    it('sin fechas, "hoy" empieza a la medianoche de Argentina: ventas, mesas pagadas, llamados, auditoría e historial', async () => {
      const l = await local()
      const plato = await l.plato('Plato', 100)
      const deAnoche = await l.mesaConSesion(ANOCHE)
      const deHoy = await l.mesaConSesion(HOY_TEMPRANO)
      const mozo = await fx.mozo(l.rest)
      for (const [mesa, momento, total] of [
        [deAnoche, ANOCHE, 700],
        [deHoy, HOY_TEMPRANO, 100],
      ] as const) {
        const pedido = await l.pedido(mesa.sesionId, mesa.mesaId, momento, [{ itemId: plato, cantidad: total / 100, precioUnitario: 100 }])
        await prisma.pedidoEdicion.create({ data: { pedidoId: pedido, justificacion: 'x', creadoEn: momento } })
        await fx.pago({ sesionId: mesa.sesionId, turnoCajaId: null, metodo: 'efectivo', estado: 'aprobado', monto: total, fechaCobro: momento })
        await prisma.llamadoMozo.create({ data: { sesionId: mesa.sesionId, mozoId: mozo, estado: 'atendido', createdAt: momento } })
      }
      const sinFechas = { restauranteId: l.rest }

      expect((await pedir('/reportes/ventas-hoy', sinFechas)).body).toMatchObject({ total: 100, cantidadSesiones: 1 })
      const pagadas = async (fecha: string) =>
        (await pedir('/sessions/pagadas', { ...sinFechas, fecha })).body.map((s: { id: string }) => s.id)
      expect(await pagadas('hoy')).toEqual([deHoy.sesionId])
      expect(await pagadas('ayer')).toEqual([deAnoche.sesionId])
      expect((await pedir(`/mozos/${mozo}/llamados-hoy`, {})).body).toEqual({ total: 1 })
      expect((await pedir('/pedidos/auditoria', sinFechas)).body).toHaveLength(1)
      expect((await pedir('/sessions/historial', sinFechas)).body.map((s: { sesionId: string }) => s.sesionId)).toEqual([deHoy.sesionId])
    })
  })

  describe('parámetros que no sirven responden 400, no 500 (B-75)', () => {
    let rest = ''
    beforeAll(async () => {
      rest = (await local()).rest
    })

    it.each([
      ['/reportes/ventas-hoy', { desde: 'ayer' }],
      ['/reportes/ventas-por-dia', { desde: '2026-13-01' }],
      ['/reportes/ventas-por-hora', { hasta: '2026-02-30' }],
      ['/reportes/top-items', { limit: '-1' }],
      ['/reportes/top-items', { limit: '0' }],
      ['/reportes/top-items', { limit: '1000' }],
      ['/pedidos/auditoria', { desde: 'ayer' }],
      ['/sessions/historial', { hasta: 'mañana' }],
    ])('%s con %o', async (ruta, query) => {
      const res = await pedir(ruta, { restauranteId: rest, ...(query as unknown as Record<string, string>) })

      expect(res.status).toBe(400)
    })
  })
})
