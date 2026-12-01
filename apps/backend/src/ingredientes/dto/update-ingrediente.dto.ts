import { ApiPropertyOptional } from '@nestjs/swagger'
import { IsBoolean } from 'class-validator'
import { SiViene } from '../../common/si-viene'
import { TextoObligatorio } from '../../common/texto-libre'
import { MAX_NOMBRE_INGREDIENTE } from '../../common/topes-de-la-carta'

export class UpdateIngredienteDto {
  @ApiPropertyOptional({ example: 'Cebolla' })
  @SiViene()
  @TextoObligatorio(MAX_NOMBRE_INGREDIENTE)
  nombre?: string

  @ApiPropertyOptional({ example: true })
  @SiViene()
  @IsBoolean()
  esAlergeno?: boolean
}
