import { IsIn, IsUUID } from 'class-validator'
import { SiViene } from '../../common/si-viene'
import { TextoObligatorio } from '../../common/texto-libre'
import { MAX_NUMERO_MESA } from '../../common/topes-de-la-carta'

export class CreateMesaDto {
  @TextoObligatorio(MAX_NUMERO_MESA)
  numero!: string

  @IsUUID()
  restauranteId!: string

  @SiViene()
  @IsIn(['libre', 'ocupada', 'reservada'])
  estado?: string
}
