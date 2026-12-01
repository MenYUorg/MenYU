import { IsIn } from 'class-validator'
import { SiViene } from '../../common/si-viene'
import { TextoObligatorio } from '../../common/texto-libre'
import { MAX_NUMERO_MESA } from '../../common/topes-de-la-carta'

export class UpdateMesaDto {
  @SiViene()
  @TextoObligatorio(MAX_NUMERO_MESA)
  numero?: string

  @SiViene()
  @IsIn(['libre', 'ocupada', 'reservada'])
  estado?: string
}
