import { ApiPropertyOptional } from '@nestjs/swagger'
import { IsBoolean, IsInt, IsPositive, Max, Min } from 'class-validator'
import { Type } from 'class-transformer'
import { EsMontoEnPesos } from '../../common/es-monto-en-pesos'
import { SiViene } from '../../common/si-viene'
import { MAX_CANTIDAD_INGREDIENTE, MAX_PRECIO, MAX_UNIDADES_INGREDIENTE } from '../../common/topes-de-la-carta'

export class UpdateIngredienteItemDto {
  @ApiPropertyOptional({ example: 2.0 })
  @SiViene()
  @Type(() => Number)
  @IsPositive()
  @Max(MAX_CANTIDAD_INGREDIENTE)
  cantidad?: number

  @ApiPropertyOptional({ example: true })
  @SiViene()
  @IsBoolean()
  esOriginal?: boolean

  @ApiPropertyOptional({ example: false })
  @SiViene()
  @IsBoolean()
  esRemovible?: boolean

  @ApiPropertyOptional({ example: true })
  @SiViene()
  @IsBoolean()
  esAgregable?: boolean

  @ApiPropertyOptional({ example: 0.5 })
  @SiViene()
  @Type(() => Number)
  @EsMontoEnPesos()
  @Min(0)
  @Max(MAX_PRECIO, { message: 'El precio extra es demasiado alto' })
  precioExtra?: number

  @ApiPropertyOptional({ example: 0 })
  @SiViene()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_UNIDADES_INGREDIENTE)
  cantidadMin?: number

  @ApiPropertyOptional({ example: 3 })
  @SiViene()
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  @Max(MAX_UNIDADES_INGREDIENTE)
  cantidadMax?: number
}
