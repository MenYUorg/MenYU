import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsInt, IsUUID, Max, Min } from 'class-validator'
import { SiViene } from '../../common/si-viene'
import { TextoObligatorio } from '../../common/texto-libre'
import { MAX_NOMBRE_CATEGORIA, MAX_ORDEN } from '../../common/topes-de-la-carta'

export class CreateCategoriaDto {
  @ApiProperty({ example: 'Entradas' })
  @TextoObligatorio(MAX_NOMBRE_CATEGORIA)
  nombre!: string

  @ApiProperty({ example: 'uuid-del-restaurante' })
  @IsUUID()
  restauranteId!: string

  @ApiPropertyOptional({ example: 1 })
  @SiViene()
  @IsInt()
  @Min(0)
  @Max(MAX_ORDEN)
  orden?: number
}
