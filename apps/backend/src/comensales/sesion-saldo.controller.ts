import { Controller, Get, Param, UseGuards } from '@nestjs/common'
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger'
import { SessionAuthGuard } from '../auth/guards/session-auth.guard'
import { DivisionService } from './division.service'

// Superficie del comensal (SessionAuthGuard, igual que el resto de este módulo) — no
// confundir con SessionsController (apps/backend/src/sessions), cuyas rutas del salón
// usan el token de Supabase del personal. El saldo y el estado son propiedades de la sesión,
// no de los comensales, por eso no cuelgan de ComensalesController (sesiones/:sesionId/comensales).
@ApiTags('sesiones')
@Controller('sesiones/:sesionId')
@UseGuards(SessionAuthGuard)
export class SesionSaldoController {
  constructor(private readonly divisionService: DivisionService) {}

  @Get('estado')
  @ApiOperation({ summary: 'Saber si la sesión de mesa sigue abierta' })
  @ApiResponse({ status: 200, description: '`activa`: false si la mesa ya se cerró o se cobró' })
  @ApiResponse({ status: 401, description: 'El token de la mesa venció' })
  @ApiResponse({ status: 404, description: 'Sesión no encontrada' })
  obtenerEstado(@Param('sesionId') sesionId: string) {
    return this.divisionService.estadoDeLaSesion(sesionId)
  }

  @Get('saldo')
  @ApiOperation({ summary: 'Consultar el saldo pendiente de pago de la sesión' })
  @ApiResponse({ status: 200, description: 'Total de la sesión, total cobrado y saldo pendiente' })
  @ApiResponse({ status: 404, description: 'Sesión no encontrada' })
  obtenerSaldo(@Param('sesionId') sesionId: string) {
    return this.divisionService.obtenerSaldo(sesionId)
  }
}
