import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsBoolean, IsInt, IsPositive, IsUUID, Max, Min } from 'class-validator'
import { Type } from 'class-transformer'
import { EsMontoEnPesos } from '../../common/es-monto-en-pesos'
import { SiViene } from '../../common/si-viene'
import { MAX_CANTIDAD_INGREDIENTE, MAX_PRECIO, MAX_UNIDADES_INGREDIENTE } from '../../common/topes-de-la-carta'

export class AddIngredienteDto {
  @ApiProperty({ example: 'uuid-del-ingrediente' })
  @IsUUID()
  ingredienteId!: string

  @ApiProperty({ example: true, description: 'Si el ingrediente es parte del plato original' })
  @IsBoolean()
  esOriginal!: boolean

  @ApiProperty({ example: 1, description: 'Cantidad en la unidad del ingrediente' })
  @Type(() => Number)
  @IsPositive()
  @Max(MAX_CANTIDAD_INGREDIENTE)
  cantidad!: number

  @ApiPropertyOptional({ example: true, description: 'Si el cliente puede quitar este ingrediente' })
  @SiViene()
  @IsBoolean()
  esRemovible?: boolean

  @ApiPropertyOptional({ example: false, description: 'Si el cliente puede agregar más de este ingrediente' })
  @SiViene()
  @IsBoolean()
  esAgregable?: boolean

  @ApiPropertyOptional({ example: 0.5, description: 'Precio adicional al agregar este ingrediente' })
  @SiViene()
  @Type(() => Number)
  @EsMontoEnPesos()
  @Min(0)
  @Max(MAX_PRECIO, { message: 'El precio extra es demasiado alto' })
  precioExtra?: number

  @ApiPropertyOptional({ example: 0, description: 'Cantidad mínima que el cliente puede pedir' })
  @SiViene()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_UNIDADES_INGREDIENTE)
  cantidadMin?: number

  @ApiPropertyOptional({ example: 3, description: 'Cantidad máxima que el cliente puede agregar' })
  @SiViene()
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  @Max(MAX_UNIDADES_INGREDIENTE)
  cantidadMax?: number
}
