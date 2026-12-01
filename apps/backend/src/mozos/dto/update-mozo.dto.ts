import { ApiPropertyOptional } from '@nestjs/swagger'
import { SiViene } from '../../common/si-viene'
import { TextoObligatorio, TextoOpcional } from '../../common/texto-libre'
import { MAX_NOMBRE_MOZO, MAX_TELEFONO } from '../../common/topes-de-la-carta'

/**
 * El email y la contraseña son de la cuenta de Supabase, si es jefe de salón lo dice su membresía y el acceso se
 * quita desde Personal: acá solo los datos del perfil.
 */
export class UpdateMozoDto {
  @ApiPropertyOptional()
  @SiViene()
  @TextoObligatorio(MAX_NOMBRE_MOZO)
  nombre?: string

  @ApiPropertyOptional()
  @TextoOpcional(MAX_TELEFONO)
  telefono?: string | null
}
