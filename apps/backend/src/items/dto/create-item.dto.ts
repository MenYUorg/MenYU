import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsBoolean, IsNumber, IsOptional, IsUUID, Max, Min } from 'class-validator'
import { EsMontoEnPesos } from '../../common/es-monto-en-pesos'
import { SiViene } from '../../common/si-viene'
import { TextoObligatorio, TextoOpcional } from '../../common/texto-libre'
import { MAX_DESCRIPCION_PLATO, MAX_NOMBRE_PLATO, MAX_PRECIO } from '../../common/topes-de-la-carta'

export class CreateItemDto {
  @ApiProperty({ example: 'uuid-del-restaurante' })
  @IsUUID()
  restauranteId!: string

  @ApiProperty({ example: 'Milanesa napolitana' })
  @TextoObligatorio(MAX_NOMBRE_PLATO)
  nombre!: string

  @ApiProperty({ example: 1500.00 })
  @IsNumber()
  @EsMontoEnPesos()
  @Min(0)
  @Max(MAX_PRECIO, { message: 'El precio es demasiado alto' })
  precioBase!: number

  @ApiPropertyOptional({ example: 'Milanesa de ternera con salsa napolitana y queso' })
  @TextoOpcional(MAX_DESCRIPCION_PLATO)
  descripcion?: string | null

  @ApiPropertyOptional({ example: 'uuid-de-la-categoria' })
  @IsOptional()
  @IsUUID()
  categoriaId?: string

  @ApiPropertyOptional({ example: 'uuid-de-la-comanda' })
  @IsOptional()
  @IsUUID()
  comandaId?: string

  @ApiPropertyOptional({ example: true })
  @SiViene()
  @IsBoolean()
  disponible?: boolean
}
