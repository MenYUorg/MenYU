import { Logger } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { comoPrisma, crearPrismaMock, PrismaMock } from '../test/prisma-mock'
import { RegistroAsistenteService } from './registro-asistente.service'

const INTENTO = { restauranteId: 'rest-1', sesionMesaId: null, pregunta: '¿Hay wifi?', modelo: 'm' }
const LIMITES = { maxPreguntasSesion: 20, maxPreguntasDia: 300, maxPreguntasDiaPorRestaurante: 100, retencionDias: 90 }
const DIA = 24 * 60 * 60 * 1000

describe('RegistroAsistenteService', () => {
  let prisma: PrismaMock
  let servicio: RegistroAsistenteService

  beforeEach(() => {
    prisma = crearPrismaMock()
    servicio = new RegistroAsistenteService(comoPrisma(prisma))
    prisma.registroAsistente.count.mockResolvedValue(0)
    prisma.registroAsistente.create.mockResolvedValue({ id: 'registro-1' })
    prisma.registroAsistente.deleteMany.mockResolvedValue({ count: 0 })
  })
  afterEach(() => jest.useRealTimers())

  describe('iniciar', () => {
    it('cuenta y registra bajo un bloqueo de la transacción', async () => {
      const inicio = await servicio.iniciar(INTENTO, LIMITES)

      expect(inicio).toEqual({ ok: true, id: 'registro-1' })
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(2)
      expect(prisma.$executeRaw.mock.invocationCallOrder[1]).toBeLessThan(prisma.registroAsistente.count.mock.invocationCallOrder[0])
    })

    // Revisión de la tanda 5: sin tiempo máximo, los que esperan el bloqueo se quedaban con una conexión del pool ocupada
    it('el que espera su turno tiene un tiempo máximo (lock_timeout), antes de tomar el bloqueo', async () => {
      await servicio.iniciar(INTENTO, LIMITES)

      const [tiempo, bloqueo] = prisma.$executeRaw.mock.calls as [TemplateStringsArray, ...unknown[]][]
      expect(tiempo[0].join('?')).toContain('lock_timeout')
      expect(tiempo.slice(1)).toEqual(['2000ms'])
      expect(bloqueo[0].join('?')).toContain('pg_advisory_xact_lock')
    })

    it('si el tiempo máximo del bloqueo se vence (lock_timeout, que Prisma trae como P2010 con el código 55P03), es no_disponible_momentaneamente', async () => {
      prisma.$transaction.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Raw query failed', { code: 'P2010', clientVersion: 'test', meta: { code: '55P03' } }),
      )

      expect(await servicio.iniciar(INTENTO, LIMITES)).toEqual({ ok: false, codigo: 'no_disponible_momentaneamente' })
    })

    it('otro P2010 (una consulta cruda que falló por otra cosa) no se disfraza: sale tal cual', async () => {
      prisma.$transaction.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Raw query failed', { code: 'P2010', clientVersion: 'test', meta: { code: '42P01' } }),
      )

      await expect(servicio.iniciar(INTENTO, LIMITES)).rejects.toThrow('Raw query failed')
    })

    it.each([
      ['de Prisma por un choque de transacciones (P2034)', 'P2034'],
      ['de Prisma por una transacción que no terminó a tiempo (P2028)', 'P2028'],
    ])('un error %s es no_disponible_momentaneamente, no un 500', async (_caso, code) => {
      prisma.$transaction.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('x', { code, clientVersion: 'test' }))

      expect(await servicio.iniciar(INTENTO, LIMITES)).toEqual({ ok: false, codigo: 'no_disponible_momentaneamente' })
    })

    it('cualquier otro error sale tal cual', async () => {
      prisma.$transaction.mockRejectedValue(new Error('se cayó la base'))

      await expect(servicio.iniciar(INTENTO, LIMITES)).rejects.toThrow('se cayó la base')
    })
  })

  describe('descartar (B-108)', () => {
    it('devuelve el intento: borra su fila', async () => {
      await servicio.descartar('registro-1')

      expect(prisma.registroAsistente.deleteMany).toHaveBeenCalledWith({ where: { id: 'registro-1' } })
    })

    it('si no se puede borrar, no rompe la respuesta de quien preguntó', async () => {
      prisma.registroAsistente.deleteMany.mockRejectedValue(new Error('sin base'))

      await expect(servicio.descartar('registro-1')).resolves.toBeUndefined()
    })

    it('si lo que falla no es un Error, igual queda en el log y no rompe nada', async () => {
      const aviso = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
      prisma.registroAsistente.deleteMany.mockRejectedValue('texto suelto')

      await expect(servicio.descartar('registro-1')).resolves.toBeUndefined()

      expect(aviso).toHaveBeenCalledWith(expect.stringContaining('texto suelto'))
      aviso.mockRestore()
    })
  })

  describe('la retención (B-94)', () => {
    it('borra las filas de más de N días', async () => {
      jest.useFakeTimers({ now: new Date('2026-12-01T12:00:00Z') })
      prisma.registroAsistente.deleteMany.mockResolvedValue({ count: 7 })

      const borradas = await servicio.borrarLoVencido(90)

      expect(borradas).toBe(7)
      expect(prisma.registroAsistente.deleteMany).toHaveBeenCalledWith({ where: { createdAt: { lt: new Date(Date.now() - 90 * DIA) } } })
    })

    it('al iniciar un intento limpia, pero a lo sumo una vez por hora', async () => {
      jest.useFakeTimers({ now: new Date('2026-12-01T12:00:00Z') })

      await servicio.iniciar(INTENTO, LIMITES)
      await servicio.iniciar(INTENTO, LIMITES)
      await jest.advanceTimersByTimeAsync(30 * 60 * 1000)
      await servicio.iniciar(INTENTO, LIMITES)
      expect(prisma.registroAsistente.deleteMany).toHaveBeenCalledTimes(1)

      await jest.advanceTimersByTimeAsync(31 * 60 * 1000)
      await servicio.iniciar(INTENTO, LIMITES)
      expect(prisma.registroAsistente.deleteMany).toHaveBeenCalledTimes(2)
    })

    it('si la limpieza falla, la pregunta sigue', async () => {
      prisma.registroAsistente.deleteMany.mockRejectedValue(new Error('sin base'))

      await expect(servicio.iniciar(INTENTO, LIMITES)).resolves.toEqual({ ok: true, id: 'registro-1' })
    })

    it('si la limpieza falla, se vuelve a intentar en la pregunta siguiente, sin esperar una hora', async () => {
      const aviso = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
      prisma.registroAsistente.deleteMany.mockRejectedValue('sin base')

      await servicio.iniciar(INTENTO, LIMITES)
      await new Promise((resolver) => setImmediate(resolver))
      await servicio.iniciar(INTENTO, LIMITES)

      expect(prisma.registroAsistente.deleteMany).toHaveBeenCalledTimes(2)
      expect(aviso).toHaveBeenCalledWith(expect.stringContaining('sin base'))
      aviso.mockRestore()
    })

    // Revisión de la tanda 5: la política dice que se borra a los 90 días; si solo limpiara cuando alguien pregunta, no era cierto
    it('limpia al arrancar y cada hora, aunque nadie pregunte; al apagar, se detiene', async () => {
      jest.useFakeTimers({ now: new Date('2026-12-01T12:00:00Z') })

      servicio.onModuleInit()
      expect(prisma.registroAsistente.deleteMany).toHaveBeenCalledTimes(1)

      await jest.advanceTimersByTimeAsync(60 * 60 * 1000)
      expect(prisma.registroAsistente.deleteMany).toHaveBeenCalledTimes(2)

      servicio.onModuleDestroy()
      await jest.advanceTimersByTimeAsync(3 * 60 * 60 * 1000)
      expect(prisma.registroAsistente.deleteMany).toHaveBeenCalledTimes(2)
    })

    it('apagar sin haber arrancado no rompe', () => {
      expect(() => servicio.onModuleDestroy()).not.toThrow()
    })

    it('si la limpieza del arranque falla, queda en el log y el servicio sigue', async () => {
      const aviso = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
      prisma.registroAsistente.deleteMany.mockRejectedValue(new Error('sin base'))

      servicio.onModuleInit()
      await new Promise((resolver) => setImmediate(resolver))

      expect(aviso).toHaveBeenCalledWith(expect.stringContaining('sin base'))
      servicio.onModuleDestroy()
      aviso.mockRestore()
    })

    it('un intento frenado por un límite no limpia', async () => {
      prisma.registroAsistente.count.mockResolvedValue(1000)

      await servicio.iniciar(INTENTO, LIMITES)

      expect(prisma.registroAsistente.deleteMany).not.toHaveBeenCalled()
    })
  })
})
