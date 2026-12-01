import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator'

/** Largo máximo de la nota con que se resuelve una revisión (la columna es VARCHAR(500)). */
export const MAX_NOTA_DE_REVISION = 500

/** Body de `POST /payments/:id/resolver-revision`. */
export class ResolverRevisionDto {
  /** El restaurante del pago: de ahí sale el rol que se exige. El pago tiene que ser de él. */
  @ApiProperty({ example: '6f1c2a40-1111-4a1b-9c3d-000000000001' })
  @IsUUID()
  restauranteId!: string

  @ApiPropertyOptional({ example: 'Devolví la plata desde Mercado Pago', maxLength: MAX_NOTA_DE_REVISION })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_NOTA_DE_REVISION)
  nota?: string
}
