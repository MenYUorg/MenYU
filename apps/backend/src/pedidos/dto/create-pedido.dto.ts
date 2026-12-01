import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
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

export class CreatePedidoItemModDto {
  @IsUUID('all')
  itemIngredienteId!: string

  @IsString()
  @IsIn(['AGREGAR', 'QUITAR'])
  accion!: string

  // Entera y de 1 en adelante (antes aceptaba 0.001 y sin máximo: quitar con cantidad 1000 dejaba el precio negativo, B-08);
  // el tope de cada ingrediente (`cantidadMax`) lo aplica el service
  @IsInt()
  @Min(1)
  @Max(CANTIDAD_MAXIMA_POR_LINEA)
  cantidad!: number
}

export class CreatePedidoItemDto {
  @IsUUID('all')
  itemId!: string

  @IsInt()
  @Min(1)
  @Max(CANTIDAD_MAXIMA_POR_LINEA)
  cantidad!: number

  @IsOptional()
  @IsString()
  @MaxLength(LARGO_MAXIMO_DE_NOTA)
  notas?: string

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MODIFICACIONES_MAXIMAS_POR_LINEA)
  @ValidateNested({ each: true })
  @Type(() => CreatePedidoItemModDto)
  mods?: CreatePedidoItemModDto[]
}

export class CreatePedidoDto {
  @IsUUID('all')
  sesionId!: string

  @IsUUID('all')
  mesaId!: string

  // Un pedido sin platos no se crea: llegaba vacío a la cocina
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(LINEAS_MAXIMAS_POR_PEDIDO)
  @ValidateNested({ each: true })
  @Type(() => CreatePedidoItemDto)
  items!: CreatePedidoItemDto[]
}
