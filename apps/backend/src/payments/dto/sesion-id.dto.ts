import { ApiProperty } from '@nestjs/swagger'
import { IsUUID } from 'class-validator'

/** Body de los endpoints de pago del comensal (`solicitar-efectivo`, `mercadopago/crear-preferencia`). */
export class SesionIdDto {
  @ApiProperty({ example: '6f1c2a40-5555-4a1b-9c3d-000000000001' })
  @IsUUID()
  sesionId!: string
}
