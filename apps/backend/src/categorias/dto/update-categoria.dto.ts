import { ApiPropertyOptional } from '@nestjs/swagger'
import { IsInt, Max, Min } from 'class-validator'
import { SiViene } from '../../common/si-viene'
import { TextoObligatorio } from '../../common/texto-libre'
import { MAX_NOMBRE_CATEGORIA, MAX_ORDEN } from '../../common/topes-de-la-carta'

export class UpdateCategoriaDto {
  @ApiPropertyOptional({ example: 'Platos principales' })
  @SiViene()
  @TextoObligatorio(MAX_NOMBRE_CATEGORIA)
  nombre?: string

  @ApiPropertyOptional({ example: 2 })
  @SiViene()
  @IsInt()
  @Min(0)
  @Max(MAX_ORDEN)
  orden?: number
}
