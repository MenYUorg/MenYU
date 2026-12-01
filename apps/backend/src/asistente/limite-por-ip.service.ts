import { Inject, Injectable } from '@nestjs/common'
import { normalizeIp, ThrottlerStorage } from '@nestjs/throttler'
import type { ConfiguracionDelAsistente } from './configuracion'
import { errorDelAsistente } from './errores'

/** El nombre del contador en el storage del throttler. */
const CONTADOR = 'asistente-ip'
/** El contador del día: aparte, para que las ventanas cortas que se renuevan no lo borren. */
const CONTADOR_DIARIO = 'asistente-ip-dia'
const UN_DIA_MS = 24 * 60 * 60 * 1000

/**
 * El límite por IP de las preguntas sin token de mesa (la carta vista desde Discovery): `ASISTENTE_THROTTLE_LIMITE`
 * cada `ASISTENTE_THROTTLE_TTL` segundos, con el storage de `@nestjs/throttler`, y además `ASISTENTE_MAX_PREGUNTAS_DIA_IP`
 * por día (B-91: con la ventana sola, una conexión podía gastar el tope diario de todos los restaurantes en unas horas). Al
 * pasarse, el bloqueo dura una ventana entera, como en el guard del throttler. Con token de mesa no se aplica: el salón comparte el wifi, y ahí manda
 * el límite por sesión.
 *
 * Lo llama AsistenteService, y no un guard, porque la validez del token la decide el service: así se aplica solo a los
 * pedidos sin una sesión válida, y solo cuentan los que pasaron las validaciones (los mismos que se registran).
 *
 * La IP es `req.ip`, que respeta el `trust proxy` de main.ts (`common/trust-proxy.ts`). El contador vive en memoria del
 * proceso, como `LimiteIntentos`: un reinicio lo borra, y con varias réplicas cada una cuenta por separado. El tope de
 * gasto real es el diario, que está en Postgres.
 */
@Injectable()
export class LimitePorIpService {
  constructor(@Inject(ThrottlerStorage) private readonly contadores: ThrottlerStorage) {}

  /** Cuenta la pregunta; si la IP se pasó del límite, `429 limite_ip`. */
  async exigir(
    ip: string | undefined,
    {
      limitePorIp,
      ventanaPorIpSegundos,
      maxPreguntasDiaPorIp,
    }: Pick<ConfiguracionDelAsistente, 'limitePorIp' | 'ventanaPorIpSegundos' | 'maxPreguntasDiaPorIp'>,
  ): Promise<void> {
    const ventanaMs = ventanaPorIpSegundos * 1000
    // Sin IP (la conexión ya se cerró), todas comparten un mismo contador: se limita de más, nunca de menos.
    const direccion = normalizeIp(ip ?? '') || 'desconocida'
    const corta = await this.contadores.increment(`${CONTADOR}:${direccion}`, ventanaMs, limitePorIp, ventanaMs, CONTADOR)
    if (corta.isBlocked) {
      const minutos = Math.max(1, Math.ceil(corta.timeToBlockExpire / 60))
      throw errorDelAsistente(
        'limite_ip',
        `Hiciste muchas preguntas seguidas. Probá de nuevo en ${minutos} ${minutos === 1 ? 'minuto' : 'minutos'}.`,
      )
    }
    // Lo que frenó la ventana corta no llega acá: no gasta del día. Pasado el día, el contador arranca de nuevo.
    const diaria = await this.contadores.increment(
      `${CONTADOR_DIARIO}:${direccion}`,
      UN_DIA_MS,
      maxPreguntasDiaPorIp,
      UN_DIA_MS,
      CONTADOR_DIARIO,
    )
    if (diaria.isBlocked) {
      const horas = Math.max(1, Math.ceil(diaria.timeToBlockExpire / 3600))
      throw errorDelAsistente('limite_ip', `Hiciste muchas preguntas hoy. Probá de nuevo en ${horas} ${horas === 1 ? 'hora' : 'horas'}.`)
    }
  }
}
