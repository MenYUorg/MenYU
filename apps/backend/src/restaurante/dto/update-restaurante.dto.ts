import { IsIn } from 'class-validator'
import { SiViene } from '../../common/si-viene'
import { TextoObligatorio } from '../../common/texto-libre'
import { MAX_NOMBRE_SECCION } from '../../common/topes-de-la-carta'
import { MAX_DIRECCION, MAX_NOMBRE } from '../../root/marcas/dto/marca-root.dto'

export class UpdateRestauranteDto {
  // El mismo tope que la consola de ROOT: el nombre va al historial de ROOT cuando ROOT actúa sobre el restaurante.
  @SiViene()
  @TextoObligatorio(MAX_NOMBRE)
  nombre?: string

  // No admite null: dejaría al restaurante sin dirección.
  @SiViene()
  @TextoObligatorio(MAX_DIRECCION)
  direccion?: string

  @SiViene()
  @IsIn(['abierto', 'seguro'])
  modoSesion?: string

  @SiViene()
  @TextoObligatorio(MAX_NOMBRE_SECCION)
  nombreSeccionRecomendados?: string
}
