import { BadRequestException, Injectable } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { rangoDeDias } from '../common/dia-argentino'
import { totalDeItems } from '../common/montos'
import { PrismaService } from '../prisma/prisma.service'

interface VentasPorHoraRow {
  hora: bigint
  total: string
}

interface VentasPorDiaRow {
  fecha: string
  total: string
  pedidos: number
}

interface TicketPromedioRow {
  ticket_promedio: string | null
}

interface TopItemRow {
  item_id: string
  nombre: string
  cantidad: bigint
  total: string
  categoria_id: string | null
  categoria_nombre: string | null
}

// Las ventas son lo pedido y no anulado, a la cantidad vigente (la que corrigió el mozo): lo mismo que se cobra (B-62).
const ESTADOS_QUE_NO_SE_VENDEN = ['cancelado', 'anulado']
const CANTIDAD_VIGENTE = Prisma.sql`COALESCE(pi.cantidad_editada, pi.cantidad)`
const VENDIDO = Prisma.sql`p.estado NOT IN (${Prisma.join(ESTADOS_QUE_NO_SE_VENDEN)}) AND ${CANTIDAD_VIGENTE} > 0`

const MAX_TOP_ITEMS = 50

@Injectable()
export class ReportesService {
  constructor(private readonly prisma: PrismaService) {}

  async ventasHoy(restauranteId: string, desde?: string, hasta?: string) {
    const { inicio, fin } = rangoDeDias(desde, hasta)

    const [rows, cantidadSesiones, ticketRows] = await Promise.all([
      this.prisma.pedidoItem.findMany({
        where: {
          pedido: {
            createdAt: { gte: inicio, lte: fin },
            mesa: { restauranteId },
            estado: { notIn: ESTADOS_QUE_NO_SE_VENDEN },
          },
        },
        select: {
          cantidad: true,
          cantidadEditada: true,
          precioUnitario: true,
          pedidoId: true,
        },
      }),
      this.prisma.sesionMesa.count({
        where: {
          cerradaEn: { gte: inicio, lte: fin },
          estado: 'cerrada',
          mesa: { restauranteId },
        },
      }),
      this.prisma.$queryRaw<TicketPromedioRow[]>`
        SELECT AVG(total_sesion) AS ticket_promedio
        FROM (
          SELECT sm.id, SUM(pi.precio_unitario * ${CANTIDAD_VIGENTE}) AS total_sesion
          FROM sesion_mesa sm
          JOIN pedido p ON p.sesion_id = sm.id
          JOIN pedido_item pi ON pi.pedido_id = p.id
          JOIN mesa m ON m.id = sm.mesa_id
          WHERE m.restaurante_id = ${restauranteId}
            AND sm.cerrada_en >= ${inicio}
            AND sm.cerrada_en <= ${fin}
            AND sm.estado = 'cerrada'
            AND ${VENDIDO}
          GROUP BY sm.id
        ) sub
      `,
    ])

    const total = totalDeItems(rows)
    const cantidadPedidos = new Set(rows.filter((r) => (r.cantidadEditada ?? r.cantidad) > 0).map((r) => r.pedidoId)).size
    const ticketPromedio = ticketRows[0]?.ticket_promedio != null
      ? Number(ticketRows[0].ticket_promedio)
      : 0

    return {
      total,
      cantidadPedidos,
      ticketPromedio: Math.round(ticketPromedio * 100) / 100,
      cantidadSesiones,
    }
  }

  async ventasPorHora(restauranteId: string, desde?: string, hasta?: string): Promise<{ hora: number; total: number }[]> {
    const { inicio, fin } = rangoDeDias(desde, hasta)

    const rows = await this.prisma.$queryRaw<VentasPorHoraRow[]>`
      SELECT
        EXTRACT(HOUR FROM (p.created_at::timestamptz AT TIME ZONE 'America/Argentina/Buenos_Aires'))::int AS hora,
        SUM(pi.precio_unitario * ${CANTIDAD_VIGENTE}) AS total
      FROM pedido_item pi
      JOIN pedido p ON p.id = pi.pedido_id
      JOIN mesa m ON m.id = p.mesa_id
      WHERE m.restaurante_id = ${restauranteId}
        AND p.created_at >= ${inicio}
        AND p.created_at <= ${fin}
        AND ${VENDIDO}
      GROUP BY hora
      ORDER BY hora
    `

    return rows.map((r) => ({
      hora: Number(r.hora),
      total: Math.round(Number(r.total) * 100) / 100,
    }))
  }

  async topItems(restauranteId: string, limit: number, desde?: string, hasta?: string): Promise<{ itemId: string; nombre: string; cantidad: number; total: number; categoriaId: string | null; categoriaNombre: string | null }[]> {
    if (!(limit >= 1 && limit <= MAX_TOP_ITEMS)) throw new BadRequestException(`limit va de 1 a ${MAX_TOP_ITEMS}`)
    const { inicio, fin } = rangoDeDias(desde, hasta)

    const rows = await this.prisma.$queryRaw<TopItemRow[]>`
      SELECT
        pi.item_id,
        im.nombre,
        SUM(${CANTIDAD_VIGENTE})::int AS cantidad,
        SUM(pi.precio_unitario * ${CANTIDAD_VIGENTE}) AS total,
        im.categoria_id,
        cm.nombre AS categoria_nombre
      FROM pedido_item pi
      JOIN pedido p ON p.id = pi.pedido_id
      JOIN mesa m ON m.id = p.mesa_id
      JOIN item_menu im ON im.id = pi.item_id
      LEFT JOIN categoria_menu cm ON cm.id = im.categoria_id
      WHERE m.restaurante_id = ${restauranteId}
        AND p.created_at >= ${inicio}
        AND p.created_at <= ${fin}
        AND ${VENDIDO}
      GROUP BY pi.item_id, im.nombre, im.categoria_id, cm.nombre
      ORDER BY cantidad DESC
      LIMIT ${limit}
    `

    return rows.map((r) => ({
      itemId: r.item_id,
      nombre: r.nombre,
      cantidad: Number(r.cantidad),
      total: Math.round(Number(r.total) * 100) / 100,
      categoriaId: r.categoria_id,
      categoriaNombre: r.categoria_nombre,
    }))
  }

  async ventasPorDia(restauranteId: string, desde?: string, hasta?: string): Promise<{ fecha: string; total: number; pedidos: number }[]> {
    const { inicio, fin } = rangoDeDias(desde, hasta)

    const rows = await this.prisma.$queryRaw<VentasPorDiaRow[]>`
      SELECT
        TO_CHAR(DATE(p.created_at::timestamptz AT TIME ZONE 'America/Argentina/Buenos_Aires'), 'YYYY-MM-DD') AS fecha,
        SUM(pi.precio_unitario * ${CANTIDAD_VIGENTE}) AS total,
        COUNT(DISTINCT p.id)::int AS pedidos
      FROM pedido p
      JOIN pedido_item pi ON pi.pedido_id = p.id
      JOIN mesa m ON m.id = p.mesa_id
      WHERE m.restaurante_id = ${restauranteId}
        AND p.created_at >= ${inicio}
        AND p.created_at <= ${fin}
        AND ${VENDIDO}
      GROUP BY DATE(p.created_at::timestamptz AT TIME ZONE 'America/Argentina/Buenos_Aires')
      ORDER BY fecha ASC
    `

    return rows.map((r) => ({
      fecha: r.fecha,
      total: Math.round(Number(r.total) * 100) / 100,
      pedidos: Number(r.pedidos),
    }))
  }
}
