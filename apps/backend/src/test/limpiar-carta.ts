import { PrismaService } from '../prisma/prisma.service'
import { FixtureDeCaja } from './fixture-de-caja'

/**
 * La limpieza de los e2e que cargan una carta y pedidos: borra lo que `FixtureDeCaja.limpiar` no cubre (categorías,
 * ingredientes, clasificaciones, modificaciones, ediciones, comensales y clientes) y después llama a la del fixture.
 */
export async function limpiarCartaYSalon(prisma: PrismaService, fx: FixtureDeCaja): Promise<void> {
  const deLaCorrida = { restaurante: { marca: { slug: { startsWith: fx.marcador } } } }
  const sesiones = await prisma.sesionMesa.findMany({
    where: { mesa: deLaCorrida },
    select: { id: true, clienteId: true, participantes: { select: { clienteId: true } } },
  })
  const sesionIds = sesiones.map((s) => s.id)
  const clienteIds = sesiones.flatMap((s) => [s.clienteId, ...s.participantes.map((p) => p.clienteId)]).filter((id): id is string => !!id)

  await prisma.pedidoItemMod.deleteMany({ where: { pedidoItem: { pedido: { mesa: deLaCorrida } } } })
  await prisma.pedidoEdicionItem.deleteMany({ where: { edicion: { pedido: { mesa: deLaCorrida } } } })
  await prisma.pedidoEdicion.deleteMany({ where: { pedido: { mesa: deLaCorrida } } })
  await prisma.itemComensal.deleteMany({ where: { comensal: { sesionId: { in: sesionIds } } } })
  await prisma.comensal.deleteMany({ where: { sesionId: { in: sesionIds } } })
  await prisma.sesionMesaCliente.deleteMany({ where: { sesionId: { in: sesionIds } } })
  await prisma.itemIngrediente.deleteMany({ where: { item: deLaCorrida } })
  await prisma.itemClasificacion.deleteMany({ where: { item: deLaCorrida } })
  await prisma.clasificacionDieta.deleteMany({ where: { nombre: { startsWith: fx.marcador } } })
  await prisma.categoriaMenu.deleteMany({ where: deLaCorrida })
  await prisma.ingrediente.deleteMany({ where: deLaCorrida })

  await fx.limpiar()

  await prisma.cliente.deleteMany({ where: { id: { in: clienteIds } } })
}
