import { Controller, Get, HttpException, Logger, Query, Res } from '@nestjs/common'
import { Response } from 'express'
import { ApiTags } from '@nestjs/swagger'
import { RequiereRolEn } from '../auth/decorators/requiere-rol.decorator'
import { UsuarioActual } from '../auth/decorators/usuario-actual.decorator'
import { ADMINISTRACION } from '../auth/roles-del-personal'
import { UsuarioAutenticado } from '../auth/supabase/usuario-autenticado'
import { MercadoPagoOAuthService } from './mercado-pago-oauth.service'

@ApiTags('payments')
@Controller('payments/mercadopago/oauth')
export class MercadoPagoOAuthController {
  private readonly logger = new Logger(MercadoPagoOAuthController.name)

  constructor(private readonly oauth: MercadoPagoOAuthService) {}

  // Devuelve la URL (no redirige): el panel la pide con su token y después navega. Solo el OWNER: conectar define a qué
  // cuenta de Mercado Pago va la plata de los cobros.
  @Get('conectar')
  @RequiereRolEn({ query: 'restauranteId' }, 'OWNER')
  async conectar(@Query('restauranteId') restauranteId: string, @UsuarioActual() usuario: UsuarioAutenticado) {
    return { url: await this.oauth.buildAuthUrl(restauranteId, usuario) }
  }

  // Solo el estado (conectado, cuándo vence, cuándo se desconectó): nunca tokens. OWNER o GERENTE; ROOT recibe 403.
  @Get('estado')
  @RequiereRolEn({ query: 'restauranteId' }, ...ADMINISTRACION)
  estado(@Query('restauranteId') restauranteId: string) {
    return this.oauth.estadoDeLaConexion(restauranteId)
  }

  // Mercado Pago vuelve acá con el navegador, sin JWT: el restaurante sale del state firmado. Siempre termina en una
  // redirección a la pantalla de Mercado Pago del admin, con un resultado fijo: nunca el mensaje de Mercado Pago.
  @Get('callback')
  async callback(
    @Query('code') code: string,
    @Query('state') state: string,
    @Query('error') error: string,
    @Res() res: Response,
  ) {
    const volver = (resultado: string) => res.redirect(`${process.env.FRONTEND_ADMIN_URL}/admin/mercado-pago?${resultado}`)

    // El vendedor canceló en Mercado Pago: vuelve sin `code` y con `error=access_denied`.
    if (error === 'access_denied') return volver('mp=error&motivo=cancelado')
    if (!code) return volver('mp=error&motivo=fallo')

    try {
      await this.oauth.handleCallback(code, state)
    } catch (err) {
      this.logger.warn(`callback de Mercado Pago: no se pudo conectar (${err instanceof HttpException ? err.message : 'error inesperado'})`)
      return volver('mp=error&motivo=fallo')
    }
    return volver('mp=conectado')
  }
}
