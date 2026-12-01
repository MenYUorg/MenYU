import { Prisma } from '@prisma/client'
import { accesoDeTest, CUENTAS, MUNDO } from '../test/acceso-de-test'
import { comoPrisma, crearPrismaMock, PrismaMock } from '../test/prisma-mock'
import { InformacionLocalService } from './informacion-local.service'

// B-111 de docs/calidad/revision-bugs: dos altas simultáneas chocaban por la clave única y una respondía 500.
describe('InformacionLocalService.guardar', () => {
  let prisma: PrismaMock
  let servicio: InformacionLocalService
  const REST = MUNDO.REST_1
  const choque = () => new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' })

  beforeEach(() => {
    prisma = crearPrismaMock()
    servicio = new InformacionLocalService(comoPrisma(prisma), accesoDeTest())
    prisma.informacionLocal.update.mockResolvedValue({ wifi: true })
  })

  it('si otro creó la fila justo antes, actualiza esa en lugar de fallar', async () => {
    prisma.informacionLocal.upsert.mockRejectedValue(choque())

    const guardada = await servicio.guardar(REST, { wifi: true }, CUENTAS.GERENTE)

    expect(prisma.informacionLocal.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { restauranteId: REST }, data: { wifi: true } }),
    )
    expect(guardada).toMatchObject({ restauranteId: REST, wifi: true })
  })

  it('cualquier otro error sale tal cual', async () => {
    prisma.informacionLocal.upsert.mockRejectedValue(new Error('se cayó la base'))

    await expect(servicio.guardar(REST, { wifi: true }, CUENTAS.GERENTE)).rejects.toThrow('se cayó la base')
  })
})
