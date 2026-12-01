import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator'
import { Type } from 'class-transformer'
import {
  CANTIDAD_MAXIMA_POR_LINEA,
  LARGO_MAXIMO_DE_NOTA,
  LINEAS_MAXIMAS_POR_PEDIDO,
  MODIFICACIONES_MAXIMAS_POR_LINEA,
} from '../../common/limites-de-pedido'

export class CreateModDto {
  @IsString()
  itemIngredienteId!: string

  @IsIn(['agregar', 'quitar'])
  accion!: 'agregar' | 'quitar'

  // Entera y de 1 en adelante; el tope de cada ingrediente (`cantidadMax`) lo aplica el service
  @IsInt()
  @Min(1)
  @Max(CANTIDAD_MAXIMA_POR_LINEA)
  cantidad!: number
}

export class CreateItemPedidoDto {
  @IsString()
  itemMenuId!: string

  @IsInt()
  @Min(1)
  @Max(CANTIDAD_MAXIMA_POR_LINEA)
  cantidad!: number

  @IsArray()
  @ArrayMaxSize(MODIFICACIONES_MAXIMAS_POR_LINEA)
  @ValidateNested({ each: true })
  @Type(() => CreateModDto)
  modificaciones!: CreateModDto[]

  @IsOptional()
  @IsString()
  @MaxLength(LARGO_MAXIMO_DE_NOTA)
  nota?: string
}

export class CreateOrderDto {
  // Un pedido sin platos no se crea: llegaba vacío a la cocina
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(LINEAS_MAXIMAS_POR_PEDIDO)
  @ValidateNested({ each: true })
  @Type(() => CreateItemPedidoDto)
  items!: CreateItemPedidoDto[]
}
