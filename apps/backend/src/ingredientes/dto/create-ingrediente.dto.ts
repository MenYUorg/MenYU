import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsBoolean, IsUUID } from 'class-validator'
import { SiViene } from '../../common/si-viene'
import { TextoObligatorio } from '../../common/texto-libre'
import { MAX_NOMBRE_INGREDIENTE } from '../../common/topes-de-la-carta'

export class CreateIngredienteDto {
  @ApiProperty({ example: 'Tomate' })
  @TextoObligatorio(MAX_NOMBRE_INGREDIENTE)
  nombre!: string

  @ApiProperty({ example: 'uuid-del-restaurante' })
  @IsUUID()
  restauranteId!: string

  @ApiPropertyOptional({ example: false, description: 'Si el ingrediente es un alérgeno común' })
  @SiViene()
  @IsBoolean()
  esAlergeno?: boolean
}
