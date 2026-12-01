import { SiViene } from '../../common/si-viene'
import { TextoObligatorio } from '../../common/texto-libre'
import { MAX_NOMBRE, MAX_SLUG } from '../../root/marcas/dto/marca-root.dto'

// Los mismos topes que la consola de ROOT: el nombre y el identificador van al historial de ROOT cuando ROOT actúa sobre la marca.
export class UpdateMarcaDto {
  @SiViene()
  @TextoObligatorio(MAX_NOMBRE)
  nombre?: string

  @SiViene()
  @TextoObligatorio(MAX_SLUG)
  slug?: string
}
