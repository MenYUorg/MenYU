import { Type } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { APICallError, simulateReadableStream } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import { PrismaService } from '../prisma/prisma.service'
import { AppE2e, crearAppE2e } from '../test/app-e2e'
import { FixtureDeCaja, marcadorDeLaCorrida } from '../test/fixture-de-caja'
import { limpiarCartaYSalon } from '../test/limpiar-carta'
import { MODELO_DEL_ASISTENTE } from './modelo'
import { RegistroAsistenteService } from './registro-asistente.service'

// Los límites del asistente y su registro contra la base (B-91, B-92, B-94, B-99 y B-108 de docs/calidad/revision-bugs). El
// modelo es un doble: ninguna llamada a Google.

const USO = {
  inputTokens: { total: 812, noCache: 812, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 23, text: 23, reasoning: undefined },
}
const respuestaDelModelo = () => ({
  stream: simulateReadableStream({
    chunks: [
      { type: 'text-start' as const, id: 't1' },
      { type: 'text-delta' as const, id: 't1', delta: 'Sí, hay wifi.' },
      { type: 'text-end' as const, id: 't1' },
      { type: 'finish' as const, finishReason: { unified: 'stop' as const, raw: undefined }, usage: USO },
    ],
    initialDelayInMs: 20,
    chunkDelayInMs: 5,
  }),
})
const doStream = jest.fn(async () => respuestaDelModelo())

const VARIABLES = [
  'ASISTENTE_THROTTLE_LIMITE',
  'ASISTENTE_MAX_PREGUNTAS_DIA',
  'ASISTENTE_MAX_PREGUNTAS_DIA_RESTAURANTE',
  'ASISTENTE_MAX_PREGUNTAS_DIA_IP',
  'ASISTENTE_MAX_PREGUNTAS_SESION',
]
/** Límites que no estorban: cada caso baja el que prueba. */
function sinLimites() {
  for (const nombre of VARIABLES) process.env[nombre] = '100000'
}

describe('Asistente: límites y registro', () => {
  let api: AppE2e
  let prisma: PrismaService
  let fx: FixtureDeCaja
  const clientes: string[] = []

  beforeAll(async () => {
    api = await crearAppE2e({
      reemplazos: [{ proveedor: MODELO_DEL_ASISTENTE as unknown as Type<unknown>, valor: new MockLanguageModelV3({ doStream }) }],
    })
    prisma = api.prisma
    fx = new FixtureDeCaja(prisma, marcadorDeLaCorrida('asistente'))
  })

  beforeEach(() => {
    doStream.mockReset().mockImplementation(async () => respuestaDelModelo())
    sinLimites()
  })

  afterAll(async () => {
    for (const nombre of VARIABLES) delete process.env[nombre]
    if (!api) return
    await limpiarCartaYSalon(prisma, fx)
    await prisma.cliente.deleteMany({ where: { id: { in: clientes } } })
    await api.cerrar()
  })

  async function local(nombre: string) {
    const marca = await fx.marca(nombre)
    const rest = await fx.restaurante(marca, nombre)
    await prisma.informacionLocal.create({ data: { restauranteId: rest, asistenteHabilitado: true, wifi: true } })
    return rest
  }
  const ruta = (rest: string) => `/asistente/${rest}/mensajes`
  const pregunta = (contenido = '¿Tienen wifi?') => ({ mensajes: [{ rol: 'usuario', contenido }] })
  const preguntar = (rest: string, token?: string) => api.pedir('post', ruta(rest), { body: pregunta(), token })
  const estados = (respuestas: { status: number }[]) => respuestas.map((r) => r.status).sort()
  const delDia = () => prisma.registroAsistente.count({ where: { createdAt: { gte: new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z') } } })

  /** Una mesa con sesión y el token de un comensal. */
  async function mesaConToken(rest: string) {
    const mesa = await fx.mesa(rest)
    const sesionId = await fx.sesion(mesa.id)
    const cliente = await prisma.cliente.create({ data: { nombre: 'Comensal' } })
    clientes.push(cliente.id)
    const token = api.obtener(JwtService).sign({ sub: cliente.id, tipo: 'cliente', sesionId, mesaId: mesa.id, restauranteId: rest })
    return { sesionId, token }
  }

  describe('varias preguntas a la vez (B-92)', () => {
    it('todas se responden: ninguna se rechaza por haber coincidido con otra', async () => {
      const rest = await local('Rafaga')

      const respuestas = await Promise.all(Array.from({ length: 20 }, () => preguntar(rest)))

      expect(estados(respuestas)).toEqual(Array(20).fill(200))
      expect(await prisma.registroAsistente.count({ where: { restauranteId: rest } })).toBe(20)
    })

    it('con una sola mesa tampoco', async () => {
      const rest = await local('RafagaMesa')
      const { token } = await mesaConToken(rest)

      const respuestas = await Promise.all(Array.from({ length: 10 }, () => preguntar(rest, token)))

      expect(estados(respuestas)).toEqual(Array(10).fill(200))
    })

    it('el límite de la mesa se cuenta justo aunque lleguen juntas', async () => {
      const rest = await local('RafagaLimite')
      const { token, sesionId } = await mesaConToken(rest)
      process.env.ASISTENTE_MAX_PREGUNTAS_SESION = '4'

      const respuestas = await Promise.all(Array.from({ length: 10 }, () => preguntar(rest, token)))

      expect(estados(respuestas)).toEqual([200, 200, 200, 200, 429, 429, 429, 429, 429, 429])
      expect(await prisma.registroAsistente.count({ where: { sesionMesaId: sesionId } })).toBe(4)
    })
  })

  describe('el tope diario de cada restaurante (B-91)', () => {
    it('un restaurante que llega a su tope no deja sin asistente a los demás', async () => {
      const ruidoso = await local('Ruidoso')
      const tranquilo = await local('Tranquilo')
      process.env.ASISTENTE_MAX_PREGUNTAS_DIA_RESTAURANTE = '5'

      const respuestas = await Promise.all(Array.from({ length: 12 }, () => preguntar(ruidoso)))
      const delOtro = await preguntar(tranquilo)

      expect(estados(respuestas)).toEqual([200, 200, 200, 200, 200, 503, 503, 503, 503, 503, 503, 503])
      const rechazada = respuestas.find((r) => r.status === 503)
      expect(JSON.parse(rechazada!.text)).toEqual({ codigo: 'no_disponible_hoy', mensaje: 'El asistente no está disponible por hoy.' })
      expect(delOtro.status).toBe(200)
      expect(await prisma.registroAsistente.count({ where: { restauranteId: ruidoso } })).toBe(5)
    })

    it('el tope global sigue valiendo, justo, para todos juntos', async () => {
      const a = await local('GlobalA')
      const b = await local('GlobalB')
      process.env.ASISTENTE_MAX_PREGUNTAS_DIA = String((await delDia()) + 6)

      const respuestas = await Promise.all([...Array(5)].flatMap(() => [preguntar(a), preguntar(b)]))

      expect(estados(respuestas).filter((s) => s === 200)).toHaveLength(6)
      expect(estados(respuestas).filter((s) => s === 503)).toHaveLength(4)
    })
  })

  describe('el token de una mesa cerrada (B-99)', () => {
    it('ya no sirve: 403 sesion_invalida y no se registra nada', async () => {
      const rest = await local('MesaCerrada')
      const { token, sesionId } = await mesaConToken(rest)
      expect((await preguntar(rest, token)).status).toBe(200)
      await prisma.sesionMesa.update({ where: { id: sesionId }, data: { estado: 'cerrada', cerradaEn: new Date() } })

      const res = await preguntar(rest, token)

      expect(res.status).toBe(403)
      expect(JSON.parse(res.text).codigo).toBe('sesion_invalida')
      expect(await prisma.registroAsistente.count({ where: { restauranteId: rest } })).toBe(1)
    })
  })

  describe('un intento que falla antes de responder no cuenta (B-108)', () => {
    it('el proveedor rechaza: 503 y la fila se devuelve', async () => {
      const rest = await local('Falla')
      doStream.mockRejectedValueOnce(
        new APICallError({ message: 'cupo', url: 'https://proveedor.test', requestBodyValues: {}, statusCode: 429, isRetryable: true }),
      )

      const res = await preguntar(rest)

      expect(res.status).toBe(503)
      expect(await prisma.registroAsistente.count({ where: { restauranteId: rest } })).toBe(0)
      expect((await preguntar(rest)).status).toBe(200)
      expect(await prisma.registroAsistente.count({ where: { restauranteId: rest } })).toBe(1)
    })

    it('un error a mitad de la respuesta sí cuenta: ya se gastó', async () => {
      const rest = await local('FallaTarde')
      doStream.mockImplementationOnce(async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start' as const, id: 't1' },
            { type: 'text-delta' as const, id: 't1', delta: 'Hay' },
            { type: 'error' as const, error: new Error('se cortó') },
          ],
        }),
      }) as unknown as ReturnType<typeof respuestaDelModelo>)

      await preguntar(rest)

      expect(await prisma.registroAsistente.count({ where: { restauranteId: rest } })).toBe(1)
    })
  })

  // Revisión de la tanda 5: sin un tiempo máximo, los que esperan el bloqueo se quedaban con una conexión del pool ocupada
  describe('si el turno del registro está ocupado', () => {
    it('la pregunta recibe no_disponible_momentaneamente en unos 2 segundos, no queda registrada y la siguiente responde', async () => {
      const rest = await local('TurnoOcupado')
      let soltar!: () => void
      const espera = new Promise<void>((resolver) => {
        soltar = resolver
      })
      // Otra transacción, aparte, que tiene el bloqueo del registro
      const ocupada = prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'registro-asistente'}))`
          await espera
        },
        { timeout: 20_000 },
      )
      await new Promise((resolver) => setTimeout(resolver, 300))

      const desde = Date.now()
      const res = await preguntar(rest)
      const tardo = Date.now() - desde
      soltar()
      await ocupada

      expect(res.status).toBe(503)
      expect(JSON.parse(res.text).codigo).toBe('no_disponible_momentaneamente')
      expect(tardo).toBeGreaterThanOrEqual(1500)
      expect(tardo).toBeLessThan(5000)
      expect(await prisma.registroAsistente.count({ where: { restauranteId: rest } })).toBe(0)
      expect((await preguntar(rest)).status).toBe(200)
    })
  })

  describe('las preguntas se borran a los 90 días (B-94)', () => {
    it('se borran las filas con más de 90 días, y las de menos quedan', async () => {
      const rest = await local('Retencion')
      const { sesionId } = await mesaConToken(rest)
      const hace = (dias: number) => new Date(Date.now() - dias * 24 * 60 * 60 * 1000)
      const fila = (createdAt: Date) => ({ restauranteId: rest, sesionMesaId: sesionId, pregunta: 'Tengo celiaquía severa', respuesta: 'Consultá al mozo', modelo: 'm', createdAt })
      await prisma.registroAsistente.createMany({ data: [fila(hace(120)), fila(hace(91)), fila(hace(89)), fila(hace(1))] })

      const borradas = await api.obtener(RegistroAsistenteService).borrarLoVencido(90)

      expect(borradas).toBeGreaterThanOrEqual(2)
      const quedan = await prisma.registroAsistente.findMany({ where: { restauranteId: rest }, select: { createdAt: true } })
      expect(quedan).toHaveLength(2)
      expect(quedan.every((f) => f.createdAt > hace(90))).toBe(true)
    })

    it('la limpieza corre sola al preguntar, sin hacer esperar la respuesta', async () => {
      const rest = await local('RetencionSola')
      await prisma.registroAsistente.create({ data: { restauranteId: rest, pregunta: 'vieja', modelo: 'm', createdAt: new Date(Date.now() - 200 * 24 * 60 * 60 * 1000) } })
      const quedan = () => prisma.registroAsistente.count({ where: { restauranteId: rest, pregunta: 'vieja' } })
      jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 60 * 60 * 1000) // pasó más de una hora desde la última

      await preguntar(rest)
      jest.restoreAllMocks()

      // La limpieza no se espera: se mira hasta que aparece (con un tope), no a los N milisegundos
      for (let intento = 0; intento < 50 && (await quedan()) > 0; intento++) await new Promise((resolver) => setTimeout(resolver, 100))
      expect(await quedan()).toBe(0)
    })
  })
})
