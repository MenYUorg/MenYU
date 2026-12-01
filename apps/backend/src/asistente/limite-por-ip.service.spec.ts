import { HttpException } from '@nestjs/common'
import { ThrottlerStorageService } from '@nestjs/throttler'
import { configuracionDelAsistente } from './configuracion'
import { LimitePorIpService } from './limite-por-ip.service'

// El límite por IP de las preguntas sin token de mesa (B-91 de docs/calidad/revision-bugs): además de la ventana corta, un
// tope por día, para que una conexión sola no pueda gastar el tope de todos.

const config = (cambios: Partial<ReturnType<typeof configuracionDelAsistente>> = {}) => ({
  ...configuracionDelAsistente(),
  limitePorIp: 3,
  ventanaPorIpSegundos: 900,
  maxPreguntasDiaPorIp: 5,
  ...cambios,
})

async function codigoDe(promesa: Promise<void>): Promise<{ codigo: string; mensaje: string } | null> {
  try {
    await promesa
    return null
  } catch (error) {
    return (error as HttpException).getResponse() as { codigo: string; mensaje: string }
  }
}

describe('LimitePorIpService', () => {
  let almacen: ThrottlerStorageService
  let servicio: LimitePorIpService

  beforeEach(() => {
    almacen = new ThrottlerStorageService()
    servicio = new LimitePorIpService(almacen)
  })
  afterEach(() => almacen.onApplicationShutdown())

  it('deja pasar hasta el límite de la ventana, y la siguiente es 429 limite_ip con los minutos', async () => {
    for (let i = 0; i < 3; i++) await servicio.exigir('1.2.3.4', config())

    const error = await codigoDe(servicio.exigir('1.2.3.4', config()))

    expect(error).toEqual({ codigo: 'limite_ip', mensaje: 'Hiciste muchas preguntas seguidas. Probá de nuevo en 15 minutos.' })
  })

  it('cada IP cuenta por separado', async () => {
    for (let i = 0; i < 3; i++) await servicio.exigir('1.2.3.4', config())

    await expect(servicio.exigir('5.6.7.8', config())).resolves.toBeUndefined()
  })

  it('con ventanas cortas que se renuevan, el tope del día igual corta: 429 limite_ip, con las horas', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-01T12:00:00Z') })
    try {
      // 5 preguntas en el día, repartidas en ventanas distintas de 15 minutos
      for (let i = 0; i < 5; i++) {
        await servicio.exigir('1.2.3.4', config())
        jest.advanceTimersByTime(16 * 60 * 1000)
      }

      const error = await codigoDe(servicio.exigir('1.2.3.4', config()))

      expect(error?.codigo).toBe('limite_ip')
      expect(error?.mensaje).toMatch(/^Hiciste muchas preguntas hoy\. Probá de nuevo en \d+ horas?\.$/)
    } finally {
      jest.useRealTimers()
    }
  })

  it('con menos de una hora para el desbloqueo del día dice "1 hora", en singular', async () => {
    jest
      .spyOn(almacen, 'increment')
      .mockResolvedValueOnce({ totalHits: 1, timeToExpire: 900, isBlocked: false, timeToBlockExpire: 0 })
      .mockResolvedValueOnce({ totalHits: 6, timeToExpire: 3000, isBlocked: true, timeToBlockExpire: 1800 })

    const error = await codigoDe(servicio.exigir('1.2.3.4', config()))

    expect(error).toEqual({ codigo: 'limite_ip', mensaje: 'Hiciste muchas preguntas hoy. Probá de nuevo en 1 hora.' })
  })

  it('un pedido frenado por la ventana corta no gasta del tope del día', async () => {
    for (let i = 0; i < 3; i++) await servicio.exigir('1.2.3.4', config())
    for (let i = 0; i < 10; i++) await codigoDe(servicio.exigir('1.2.3.4', config()))

    // Pasó la ventana corta: quedan 2 del día (3 contadas), no 0
    const diario = await almacen.increment('asistente-ip-dia:1.2.3.4', 86_400_000, 5, 86_400_000, 'asistente-ip-dia')

    expect(diario.totalHits).toBe(4)
  })

  it('sin IP, todas comparten un contador', async () => {
    for (let i = 0; i < 3; i++) await servicio.exigir(undefined, config())

    expect((await codigoDe(servicio.exigir(undefined, config())))?.codigo).toBe('limite_ip')
  })
})
