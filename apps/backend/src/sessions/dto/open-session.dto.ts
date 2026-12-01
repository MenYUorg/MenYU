import { IsOptional, IsString, Matches, MaxLength } from 'class-validator'

// Largos máximos: la ruta es pública, y el restaurante queda en memoria como clave del límite de intentos (B-43). La forma del
// id admite los viejos que no son UUID (`r-001`), como IdRestaurantePipe.

export class OpenSessionDto {
  @IsOptional()
  @IsString()
  @MaxLength(128)
  tableCode?: string

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,64}$/, { message: 'El restaurante no es válido' })
  restauranteId?: string

  @IsOptional()
  @IsString()
  @MaxLength(10)
  pin?: string

  @IsOptional()
  @IsString()
  @MaxLength(10)
  codigoSesion?: string
}
