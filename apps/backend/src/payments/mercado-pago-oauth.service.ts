import { Injectable, BadRequestException, Logger, ServiceUnavailableException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { CryptoService } from '../common/crypto.service'
import { UsuarioAutenticado } from '../auth/supabase/usuario-autenticado'

// El state de OAuth es un JWT propio: con otra clave que la de login (no sirve como token de sesión ni al revés),
// un audience fijo y 10 minutos de vida, lo que dura ir a Mercado Pago, autorizar y volver.
const STATE_AUDIENCE = 'mp-oauth-state'
const STATE_VIDA = '10m'

const URL_DEL_TOKEN = 'https://api.mercadopago.com/oauth/token'
const MENSAJE_NO_CONECTADO = 'Este restaurante no tiene Mercado Pago conectado'

// DT-05. El access token dura 180 días y el refresh token rota en cada renovación. Se renueva con 14 días de margen:
// una falla de Mercado Pago no deja a un restaurante sin cobrar de un día para el otro.
export const MARGEN_DE_RENOVACION_MS = 14 * 24 * 60 * 60 * 1000
// El fetch corta antes que la transacción: si Mercado Pago se cuelga, el error es el del fetch y no el de Prisma, que
// cerraría la transacción a mitad de camino. La espera de conexión es lo que se aguarda por un lugar en el pool.
export const TIMEOUT_DEL_FETCH_MS = 8_000
export const TIMEOUT_DE_LA_TRANSACCION_MS = 15_000
export const ESPERA_DE_CONEXION_MS = 5_000
// Tras una renovación fallida (que no es invalid_grant) no se vuelve a intentar durante este tiempo: sin esto, cada
// cobro de un restaurante con el token por vencer esperaría el timeout de Mercado Pago.
export const ESPERA_TRAS_FALLO_MS = 5 * 60 * 1000

interface StateOAuth {
  restauranteId: string
  /** Quién inició la conexión (la cuenta de Supabase). */
  usuarioId: string
}

/** Lo que `renovar` leyó con el restaurante bloqueado. Los nombres son los de las columnas: viene de un SQL crudo. */
interface FilaDeTokens {
  mp_access_token: string | null
  mp_refresh_token: string | null
  mp_token_expires_at: Date | null
}

type ResultadoDeRenovar =
  | { tipo: 'token'; accessToken: string }
  // Mercado Pago dijo invalid_grant: el vendedor revocó el acceso o el refresh token ya no sirve. Hay que reconectar.
  | { tipo: 'reconectar' }
  // La renovación falló por otra causa. Si el token todavía no venció se sigue usando; si venció, no hay nada que usar.
  | { tipo: 'fallo'; accessVigente: string | null }

@Injectable()
export class MercadoPagoOAuthService {
  private readonly logger = new Logger(MercadoPagoOAuthService.name)
  // Hasta cuándo no reintentar la renovación de cada restaurante. En memoria: con varias instancias cada una espera lo
  // suyo, y el bloqueo de la fila evita que se pisen.
  private readonly noReintentarHasta = new Map<string, number>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly jwt: JwtService,
  ) {}

  /** OWNER o GERENTE del restaurante lo exige la ruta (`@RequiereRolEn`). */
  async buildAuthUrl(restauranteId: string, usuario: UsuarioAutenticado): Promise<string> {
    const state: StateOAuth = { restauranteId, usuarioId: usuario.id }
    const params = new URLSearchParams({
      client_id: process.env.MP_CLIENT_ID!,
      response_type: 'code',
      platform_id: 'mp',
      redirect_uri: `${process.env.BASE_URL}/payments/mercadopago/oauth/callback`,
      state: this.jwt.sign(state, { secret: this.claveState(), audience: STATE_AUDIENCE, expiresIn: STATE_VIDA }),
    })
    return `https://auth.mercadopago.com/authorization?${params.toString()}`
  }

  /** Solo el estado de la conexión: `select` explícito, sin ningún `mp_*` que sea un token. */
  async estadoDeLaConexion(restauranteId: string): Promise<{ conectado: boolean; venceEn: string | null; desconectadoEn: string | null }> {
    const r = await this.prisma.restaurante.findUnique({
      where: { id: restauranteId },
      select: { mpAccessToken: true, mpTokenExpiresAt: true, mpDesconectadoEn: true },
    })
    const conectado = !!r?.mpAccessToken
    return {
      conectado,
      venceEn: conectado ? (r?.mpTokenExpiresAt?.toISOString() ?? null) : null,
      desconectadoEn: conectado ? null : (r?.mpDesconectadoEn?.toISOString() ?? null),
    }
  }

  async handleCallback(code: string, state: string) {
    const { restauranteId } = this.leerState(state)

    const res = await fetch(URL_DEL_TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: process.env.MP_CLIENT_ID,
        client_secret: process.env.MP_CLIENT_SECRET,
        grant_type: 'authorization_code',
        code,
        redirect_uri: `${process.env.BASE_URL}/payments/mercadopago/oauth/callback`,
      }),
    })

    if (!res.ok) {
      throw new BadRequestException('No se pudo intercambiar el código de OAuth con Mercado Pago')
    }

    const data = await res.json()

    await this.prisma.restaurante.update({
      where: { id: restauranteId },
      data: {
        mpAccessToken: this.crypto.encrypt(data.access_token),
        mpRefreshToken: this.crypto.encrypt(data.refresh_token),
        mpUserId: String(data.user_id),
        mpTokenExpiresAt: new Date(Date.now() + data.expires_in * 1000),
        mpDesconectadoEn: null,
      },
    })
    this.noReintentarHasta.delete(restauranteId)
    // Para confirmar si Mercado Pago entrega `offline_access` (lo que habilita renovar con el refresh token) aunque la URL
    // de autorización no pida ningún scope. Solo el scope y el restaurante: nunca los tokens ni el resto de la respuesta.
    const scope = typeof data.scope === 'string' ? data.scope.replace(/[^\w .:-]/g, '').slice(0, 100) : 'sin-scope'
    this.logger.log(`conexión de Mercado Pago: restaurante ${restauranteId}, scope="${scope}"`)

    return { conectado: true }
  }

  /**
   * El access token vigente del restaurante, descifrado. Es el único lugar que lo lee: si falta menos del margen para
   * que venza, lo renueva antes (DT-05). 400 si el restaurante no tiene Mercado Pago conectado (o si Mercado Pago
   * rechazó el refresh token y hubo que desconectarlo); 503 si el token venció y no se pudo renovar.
   */
  async getAccessTokenDecrypted(restauranteId: string): Promise<string> {
    const restaurante = await this.prisma.restaurante.findUnique({
      where: { id: restauranteId },
      select: { mpAccessToken: true, mpTokenExpiresAt: true, mpRefreshToken: true },
    })
    if (!restaurante?.mpAccessToken) {
      throw new BadRequestException(MENSAJE_NO_CONECTADO)
    }
    const vence = restaurante.mpTokenExpiresAt?.getTime()
    // Sin fecha de vencimiento no hay cómo saber cuándo renovar: se usa el token tal cual, como hasta ahora.
    if (vence === undefined || vence - Date.now() > MARGEN_DE_RENOVACION_MS) {
      return this.crypto.decrypt(restaurante.mpAccessToken)
    }

    const espera = this.noReintentarHasta.get(restauranteId)
    if (espera !== undefined && espera > Date.now()) return this.alFallarLaRenovacion(restaurante.mpAccessToken, vence)

    const resultado = await this.renovar(restauranteId)
    if (resultado.tipo === 'token') return resultado.accessToken
    if (resultado.tipo === 'reconectar') throw new BadRequestException(MENSAJE_NO_CONECTADO)
    if (resultado.accessVigente) return resultado.accessVigente
    throw new ServiceUnavailableException('No se pudo renovar la conexión con Mercado Pago')
  }

  /** Con el token todavía vigente se sigue usando; vencido, no hay con qué cobrar. */
  private alFallarLaRenovacion(accessCifrado: string, vence: number): string {
    if (vence > Date.now()) return this.crypto.decrypt(accessCifrado)
    throw new ServiceUnavailableException('No se pudo renovar la conexión con Mercado Pago')
  }

  /**
   * Renueva con el restaurante bloqueado (`FOR UPDATE`): dos cobros o webhooks a la vez no pueden gastar el mismo refresh
   * token (rota en cada uso). El segundo espera, relee, ve el token ya renovado y lo usa. La llamada a Mercado Pago va
   * adentro del bloqueo a propósito, con el timeout del fetch menor al de la transacción.
   */
  private async renovar(restauranteId: string): Promise<ResultadoDeRenovar> {
    const resultado = await this.prisma.$transaction(
      async (tx): Promise<ResultadoDeRenovar> => {
        const [fila] = await tx.$queryRaw<FilaDeTokens[]>(Prisma.sql`
          SELECT mp_access_token, mp_refresh_token, mp_token_expires_at
          FROM restaurante
          WHERE id = ${restauranteId}
          FOR UPDATE`)
        if (!fila?.mp_access_token) return { tipo: 'reconectar' }

        const vence = fila.mp_token_expires_at?.getTime()
        // Otro proceso lo renovó mientras esperábamos el bloqueo.
        if (vence === undefined || vence - Date.now() > MARGEN_DE_RENOVACION_MS) {
          return { tipo: 'token', accessToken: this.crypto.decrypt(fila.mp_access_token) }
        }
        const accessVigente = vence > Date.now() ? this.crypto.decrypt(fila.mp_access_token) : null
        if (!fila.mp_refresh_token) {
          this.logger.error(`renovar token de Mercado Pago: el restaurante ${restauranteId} no tiene refresh token`)
          return { tipo: 'fallo', accessVigente }
        }

        const respuesta = await this.pedirRenovacion(restauranteId, this.crypto.decrypt(fila.mp_refresh_token))
        if (respuesta === 'invalid_grant') {
          // El vendedor revocó el acceso, o el refresh token ya no sirve. Con el grant muerto, el access token también.
          await tx.restaurante.update({
            where: { id: restauranteId },
            data: { mpAccessToken: null, mpRefreshToken: null, mpUserId: null, mpTokenExpiresAt: null, mpDesconectadoEn: new Date() },
          })
          this.logger.error(
            `renovar token de Mercado Pago: invalid_grant, el restaurante ${restauranteId} se desconectó y tiene que reconectar`,
          )
          return { tipo: 'reconectar' }
        }
        if (respuesta === null) return { tipo: 'fallo', accessVigente }

        // El refresh token nuevo se guarda junto con el access token: es una sola escritura.
        await tx.restaurante.update({
          where: { id: restauranteId },
          data: {
            mpAccessToken: this.crypto.encrypt(respuesta.access_token),
            mpRefreshToken: this.crypto.encrypt(respuesta.refresh_token),
            mpTokenExpiresAt: new Date(Date.now() + respuesta.expires_in * 1000),
          },
        })
        return { tipo: 'token', accessToken: respuesta.access_token }
      },
      { timeout: TIMEOUT_DE_LA_TRANSACCION_MS, maxWait: ESPERA_DE_CONEXION_MS },
    )

    if (resultado.tipo === 'fallo') this.noReintentarHasta.set(restauranteId, Date.now() + ESPERA_TRAS_FALLO_MS)
    else this.noReintentarHasta.delete(restauranteId)
    return resultado
  }

  /**
   * `POST /oauth/token` con `grant_type=refresh_token`. Devuelve los tokens, `'invalid_grant'` si Mercado Pago rechazó
   * el refresh token, o `null` ante cualquier otra falla (ya registrada en el log). Un 401 o 403 no es del
   * restaurante: lo más probable es un `MP_CLIENT_ID` o `MP_CLIENT_SECRET` mal configurados, y desconectar por eso
   * dejaría sin cobrar a todos. Nunca lanza ni loguea tokens ni el cuerpo de la respuesta.
   */
  private async pedirRenovacion(
    restauranteId: string,
    refreshToken: string,
  ): Promise<{ access_token: string; refresh_token: string; expires_in: number } | 'invalid_grant' | null> {
    let res: Response
    try {
      res = await fetch(URL_DEL_TOKEN, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: process.env.MP_CLIENT_ID,
          client_secret: process.env.MP_CLIENT_SECRET,
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
        }),
        signal: AbortSignal.timeout(TIMEOUT_DEL_FETCH_MS),
      })
    } catch (err) {
      const nombre = err instanceof Error ? err.name : 'desconocido'
      this.logger.error(`renovar token de Mercado Pago: sin respuesta para el restaurante ${restauranteId} (${nombre})`)
      return null
    }

    const cuerpo: unknown = await res.json().catch(() => null)
    const codigo = typeof cuerpo === 'object' && cuerpo !== null ? (cuerpo as { error?: unknown }).error : undefined

    if (res.ok) {
      const datos = cuerpo as { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown } | null
      if (
        typeof datos?.access_token === 'string' &&
        typeof datos.refresh_token === 'string' &&
        typeof datos.expires_in === 'number' &&
        datos.expires_in > 0
      ) {
        return { access_token: datos.access_token, refresh_token: datos.refresh_token, expires_in: datos.expires_in }
      }
      this.logger.error(`renovar token de Mercado Pago: respuesta sin tokens para el restaurante ${restauranteId}`)
      return null
    }
    if (res.status === 400 && codigo === 'invalid_grant') return 'invalid_grant'

    const detalle =
      res.status === 401 || res.status === 403
        ? ' (revisar MP_CLIENT_ID y MP_CLIENT_SECRET: no es un problema del restaurante, no se tocaron sus tokens)'
        : ''
    this.logger.error(
      `renovar token de Mercado Pago: status ${res.status}${typeof codigo === 'string' ? ` ${codigo}` : ''} ` +
        `para el restaurante ${restauranteId}${detalle}`,
    )
    return null
  }

  private claveState(): string {
    // Sin secreto la clave sería "undefined:mp-oauth-state", y cualquiera podría firmar un state válido.
    if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET no está configurado')
    return `${process.env.JWT_SECRET}:${STATE_AUDIENCE}`
  }

  private leerState(state: string): StateOAuth {
    try {
      const datos = this.jwt.verify<StateOAuth>(state, { secret: this.claveState(), audience: STATE_AUDIENCE })
      if (typeof datos.restauranteId !== 'string') throw new Error('state sin restaurante')
      return datos
    } catch {
      throw new BadRequestException('La conexión con Mercado Pago no es válida o venció. Volvé a intentarlo.')
    }
  }
}
