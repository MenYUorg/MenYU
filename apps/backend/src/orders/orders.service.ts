import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { verificarSesionDeMesa } from '../auth/guards/session-auth.guard'
import { PrismaService } from '../prisma/prisma.service'
import { MenyuGateway } from '../gateway/menyu.gateway'
import { CreateOrderDto } from './dto/create-order.dto'
import { precioVigente } from '../items/descuento.util'
import { exigirModificacionesSinRepetir, extraDeLaModificacion } from '../common/modificaciones-de-pedido'
import { sumarMontos } from '../common/montos'
import { exigirRestauranteDisponible, SELECT_DISPONIBILIDAD } from '../common/restaurante-disponible'

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly gateway: MenyuGateway,
  ) {}

  async create(authHeader: string | undefined, dto: CreateOrderDto) {
    const payload = verificarSesionDeMesa(this.jwt, authHeader, 'Solo clientes pueden crear pedidos')

    const { sesionId, mesaId, restauranteId, sub: clienteId } = payload

    const sesion = await this.prisma.sesionMesa.findUnique({
      where: { id: sesionId },
      include: { mesa: { select: { restaurante: { select: SELECT_DISPONIBILIDAD } } } },
    })
    if (!sesion || sesion.estado !== 'activa') {
      throw new BadRequestException('Sesión no activa')
    }
    // Con el local dado de baja la mesa solo puede pagar: el personal ya no tiene acceso y nadie vería el pedido (B-69)
    exigirRestauranteDisponible(sesion.mesa.restaurante)

    const itemIds = dto.items.map((i) => i.itemMenuId)
    // Solo lo disponible, como la carta pública: un plato dado de baja no se puede pedir con un carrito viejo.
    const dbItems = await this.prisma.itemMenu.findMany({
      where: { id: { in: itemIds }, restauranteId, disponible: true },
      include: { ingredientes: true },
    })

    if (dbItems.length !== new Set(itemIds).size) {
      throw new NotFoundException(await this.mensajeDePlatosNoDisponibles(itemIds, dbItems, restauranteId))
    }

    const dbMap = new Map(dbItems.map((i) => [i.id, i]))

    // Lo que rechaza va antes de abrir la transacción: cada modificación se valida contra el ingrediente de ESE plato y el
    // precio sale del servidor (el vigente, con descuento si lo tiene; los extras, a precio normal; quitar no cambia nada).
    const lineas = dto.items.map((item) => {
      const dbItem = dbMap.get(item.itemMenuId)!
      // Un carrito guardado antes de que el local cambiara el plato puede traer modificaciones que ya no valen: el mensaje
      // dice de qué plato son, para que la persona sepa qué sacar.
      let extras: number[]
      try {
        exigirModificacionesSinRepetir(item.modificaciones)
        extras = item.modificaciones.map((mod) =>
          extraDeLaModificacion(mod, dbItem.ingredientes.find((ii) => ii.id === mod.itemIngredienteId)),
        )
      } catch (err) {
        if (err instanceof BadRequestException) throw new BadRequestException(`${dbItem.nombre}: ${err.message}`)
        throw err
      }
      return { item, dbItem, precioUnitario: sumarMontos([precioVigente(dbItem), ...extras]) }
    })

    const pedido = await this.prisma.$transaction(async (tx) => {
      // La sesión se escribe (solo si sigue activa) antes del pedido: choca con el cierre de la mesa por un cobro, que reintenta
      // con este pedido ya adentro. Sin esto el pedido podía entrar a una mesa recién cobrada: a cocina, y sin cobrar.
      const { count } = await tx.sesionMesa.updateMany({
        where: { id: sesionId, estado: 'activa' },
        data: { estado: 'activa' },
      })
      if (count === 0) throw new BadRequestException('Sesión no activa')

      const created = await tx.pedido.create({
        data: {
          sesionId,
          mesaId,
          estado: 'pendiente',
          items: {
            create: lineas.map(({ item, dbItem, precioUnitario }) => ({
              itemId: item.itemMenuId,
              clienteId,
              cantidad: item.cantidad,
              precioUnitario,
              comandaId: dbItem.comandaId,
              notas: item.nota ?? null,
              mods: {
                create: item.modificaciones.map((mod) => ({
                  itemIngredienteId: mod.itemIngredienteId,
                  accion: mod.accion,
                  cantidad: mod.cantidad,
                })),
              },
            })),
          },
        },
        include: {
          mesa: { select: { numero: true } },
          items: {
            include: {
              item: { select: { nombre: true } },
              mods: {
                include: {
                  itemIngrediente: {
                    include: { ingrediente: { select: { nombre: true } } },
                  },
                },
              },
            },
          },
        },
      })

      return created
    })

    this.gateway.emitOrderNew(restauranteId, pedido)

    return pedido
  }

  /**
   * El mensaje del 404 cuando falta algún plato: si existe en el restaurante pero está dado de baja (`disponible: false`), se
   * lo nombra, para que la persona sepa cuál sacar del carrito; si no existe, es el mensaje general.
   */
  private async mensajeDePlatosNoDisponibles(
    itemIds: string[],
    disponibles: { id: string }[],
    restauranteId: string,
  ): Promise<string> {
    const hay = new Set(disponibles.map((i) => i.id))
    const faltantes = [...new Set(itemIds)].filter((id) => !hay.has(id))
    const dadosDeBaja = await this.prisma.itemMenu.findMany({
      where: { id: { in: faltantes }, restauranteId },
      select: { nombre: true },
    })
    const nombres = (dadosDeBaja ?? []).map((i) => i.nombre).filter(Boolean)
    if (nombres.length === 0) return 'Uno o más ítems no están disponibles en este restaurante'
    const lista = nombres.map((n) => `«${n}»`).join(', ')
    return nombres.length === 1
      ? `El plato ${lista} ya no está disponible: sacalo del carrito para seguir`
      : `Los platos ${lista} ya no están disponibles: sacalos del carrito para seguir`
  }

  async findBySesion(authHeader: string | undefined) {
    const payload = verificarSesionDeMesa(this.jwt, authHeader, 'Solo clientes pueden consultar sus pedidos')

    return this.prisma.pedido.findMany({
      where: { sesionId: payload.sesionId },
      orderBy: { createdAt: 'asc' },
      include: {
        items: {
          include: {
            item: { select: { nombre: true } },
            mods: {
              include: {
                itemIngrediente: {
                  include: { ingrediente: { select: { nombre: true } } },
                },
              },
            },
          },
        },
      },
    })
  }
}
