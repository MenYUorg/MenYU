import { Prisma } from '@prisma/client'
import { AccesoService } from '../auth/supabase/acceso.service'
import { MenyuGateway } from '../gateway/menyu.gateway'
import { PrismaService } from '../prisma/prisma.service'
import { StorageService } from '../storage/storage.service'
import { accesoDeTest, CUENTAS, MUNDO } from '../test/acceso-de-test'
import { comoPrisma, crearPrismaMock, PrismaMock } from '../test/prisma-mock'
import { ItemsService } from './items.service'

// B-35 de docs/calidad/revision-bugs: `menu:updated` solo salía al editar un plato y al cambiar su descuento. Crear o borrar un
// plato, cambiar su foto o sus ingredientes no avisaba: el comensal miraba una carta vieja, y un pedido con un ingrediente que
// había cambiado se rechazaba con un 400.

const REST = MUNDO.REST_1
const OWNER = CUENTAS.OWNER_A
const ITEM = {
  id: 'item-1',
  restauranteId: REST,
  nombre: 'Milanesa',
  precioBase: new Prisma.Decimal('1500.00'),
  precioDescuento: null,
  recomendadoEn: null,
  imagenUrl: 'https://storage/items/item-1',
}
const archivo = { buffer: Buffer.from('x'), mimetype: 'image/png' } as Express.Multer.File

describe('ItemsService: cada cambio de la carta avisa a quienes la están mirando (B-35)', () => {
  let prisma: PrismaMock
  let gateway: { emitMenuUpdated: jest.Mock }
  let storage: { uploadFile: jest.Mock; deleteFile: jest.Mock }
  let service: ItemsService

  beforeEach(() => {
    prisma = crearPrismaMock()
    gateway = { emitMenuUpdated: jest.fn() }
    storage = { uploadFile: jest.fn().mockResolvedValue('https://storage/items/item-1'), deleteFile: jest.fn() }
    prisma.itemMenu.findUnique.mockResolvedValue(ITEM)
    prisma.itemMenu.findFirst.mockResolvedValue(null)
    prisma.itemMenu.create.mockResolvedValue(ITEM)
    prisma.itemMenu.update.mockResolvedValue(ITEM)
    prisma.ingrediente.findUnique.mockResolvedValue({ id: 'ing-1', restauranteId: REST })
    prisma.itemIngrediente.findFirst.mockResolvedValue(null)
    prisma.itemIngrediente.findUnique.mockResolvedValue({ id: 'ii-1', itemId: 'item-1', item: { restauranteId: REST } })
    prisma.pedidoItem.count.mockResolvedValue(0)
    prisma.pedidoItemMod.count.mockResolvedValue(0)
    service = new ItemsService(
      comoPrisma(prisma) as PrismaService,
      storage as unknown as StorageService,
      gateway as unknown as MenyuGateway,
      accesoDeTest() as AccesoService,
    )
  })

  it.each<[string, () => Promise<unknown>]>([
    ['crear un plato', () => service.create({ restauranteId: REST, nombre: 'Flan', precioBase: 800 })],
    ['subir su foto', () => service.uploadImagen('item-1', archivo, OWNER)],
    ['quitar su foto', () => service.removeImagen('item-1', OWNER)],
    ['borrarlo', () => service.remove('item-1', OWNER)],
    ['asociarle un ingrediente', () => service.addIngrediente('item-1', { ingredienteId: 'ing-1', esOriginal: true, cantidad: 1 }, OWNER)],
    ['cambiar un ingrediente (por ejemplo, que deje de ser removible)', () => service.updateIngrediente('item-1', 'ii-1', { esRemovible: false }, OWNER)],
    ['desasociar un ingrediente', () => service.removeIngrediente('item-1', 'ii-1', OWNER)],
  ])('%s emite menu:updated del restaurante', async (_operacion, hacer) => {
    await hacer()

    expect(gateway.emitMenuUpdated).toHaveBeenCalledTimes(1)
    expect(gateway.emitMenuUpdated).toHaveBeenCalledWith(REST)
  })

  it('una operación rechazada no avisa', async () => {
    prisma.pedidoItem.count.mockResolvedValue(3) // aparece en pedidos: no se puede borrar

    await expect(service.remove('item-1', OWNER)).rejects.toThrow()

    expect(gateway.emitMenuUpdated).not.toHaveBeenCalled()
  })
})
