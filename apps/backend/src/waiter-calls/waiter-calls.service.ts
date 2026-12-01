import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { exigirSuSesion, verificarSesionDeMesa } from '../auth/guards/session-auth.guard'
import { AccesoService } from '../auth/supabase/acceso.service'
import { UsuarioAutenticado } from '../auth/supabase/usuario-autenticado'
import { SELECT_DISPONIBILIDAD, restauranteDisponible } from '../common/restaurante-disponible'
import { PrismaService } from '../prisma/prisma.service'
import { MenyuGateway } from '../gateway/menyu.gateway'
import { CreateWaiterCallDto } from './dto/create-waiter-call.dto'

@Injectable()
export class WaiterCallsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly gateway: MenyuGateway,
    private readonly acceso: AccesoService,
  ) {}

  /** El rol en el restaurante lo exige la ruta (`@RequiereRolEn`). */
  async findByRestaurante(restauranteId: string) {
    // Paso 1: mesas del restaurante
    const mesas = await this.prisma.mesa.findMany({
      where: { restauranteId },
      select: { id: true },
    })
    const mesaIds = mesas.map((m) => m.id)
    if (mesaIds.length === 0) return []

    // Paso 2: sesiones activas de esas mesas
    const sesiones = await this.prisma.sesionMesa.findMany({
      where: { mesaId: { in: mesaIds }, estado: 'activa' },
      select: { id: true, mesa: { select: { numero: true } } },
    })
    const sesionIds = sesiones.map((s) => s.id)
    const mesaNumPorSesion = new Map(sesiones.map((s) => [s.id, s.mesa.numero]))
    if (sesionIds.length === 0) return []

    // Paso 3: llamados pendientes de esas sesiones
    const llamados = await this.prisma.llamadoMozo.findMany({
      where: { sesionId: { in: sesionIds }, estado: 'pendiente' },
      orderBy: { createdAt: 'asc' },
    })

    return llamados.map((l) => ({
      ...l,
      sesion: { mesa: { numero: mesaNumPorSesion.get(l.sesionId) ?? '' } },
    }))
  }

  async llamar(dto: CreateWaiterCallDto, authHeader: string | undefined) {
    const payload = verificarSesionDeMesa(this.jwt, authHeader, 'Solo clientes pueden llamar al mozo')
    exigirSuSesion(payload, dto.sesionId)

    const { restauranteId } = payload

    // a. Verificar sesión activa con mesa
    const sesion = await this.prisma.sesionMesa.findUnique({
      where: { id: dto.sesionId },
      include: { mesa: { select: { numero: true, restaurante: { select: SELECT_DISPONIBILIDAD } } } },
    })
    if (!sesion) throw new NotFoundException('Sesión no encontrada')
    if (sesion.estado !== 'activa') {
      throw new BadRequestException('La sesión no está activa')
    }
    // Con el restaurante (o su marca) dado de baja, el personal perdió el acceso y recibe 403 al atender: el llamado
    // quedaría pendiente para siempre (entrega 4.7 de docs/auth/specs/auth.md).
    if (!restauranteDisponible(sesion.mesa.restaurante)) {
      throw new ForbiddenException('Este restaurante no está disponible')
    }

    // b. Persistir el llamado, salvo que ya haya uno igual sin atender: ahí no se crea ni se vuelve a avisar (B-31: cada toque
    // sumaba una tarjeta al panel, sin límite). Los de una misma mesa van de a uno, bloqueando la fila de su sesión, así dos
    // toques a la vez no crean dos. Una transacción serializable no sirve acá: sin índice por sesión, dos mesas cualesquiera
    // chocaban entre sí.
    const motivo = dto.motivo ?? 'general'
    const llamado = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "sesion_mesa" WHERE id = ${dto.sesionId} FOR NO KEY UPDATE`
      const pendiente = await tx.llamadoMozo.findFirst({
        where: { sesionId: dto.sesionId, motivo, estado: 'pendiente' },
        select: { id: true },
      })
      if (pendiente) return null
      return tx.llamadoMozo.create({ data: { sesionId: dto.sesionId, motivo } })
    })
    if (!llamado) return { ok: true }

    // c. Emitir evento al mozo
    this.gateway.emitMozoCalled(restauranteId, {
      llamadoId: llamado.id,
      sesionId: dto.sesionId,
      mesaNumero: sesion.mesa.numero,
      motivo: llamado.motivo ?? 'general',
    })

    return { ok: true }
  }

  /**
   * Lo atiende un JEFE_SALON o un MOZO del restaurante del llamado, con su `Mozo` activo: el llamado queda a su nombre
   * (`mozoId` sale de su cuenta, nunca del body).
   */
  async atender(id: string, usuario: UsuarioAutenticado) {
    const llamado = await this.prisma.llamadoMozo.findUnique({
      where: { id },
      select: { estado: true, sesionId: true, sesion: { select: { mesa: { select: { restauranteId: true } } } } },
    })
    if (!llamado) throw new NotFoundException('Llamado no encontrado')

    const { restauranteId } = llamado.sesion.mesa
    await this.acceso.exigirRol(usuario.id, restauranteId, ['JEFE_SALON', 'MOZO'])
    const mozo = await this.acceso.exigirMozo(usuario.id, restauranteId)
    const yaAtendido = new BadRequestException('Este llamado ya fue atendido')
    if (llamado.estado !== 'pendiente') throw yaAtendido

    // Si dos mozos lo atienden a la vez, queda a nombre del primero: la escritura vuelve a mirar el estado.
    const { count } = await this.prisma.llamadoMozo.updateMany({
      where: { id, estado: 'pendiente' },
      data: { estado: 'atendido', mozoId: mozo.id },
    })
    if (count === 0) throw yaAtendido
    this.gateway.emitLlamadoAtendido(restauranteId, { llamadoId: id, sesionId: llamado.sesionId })
    return { id, estado: 'atendido', mozoId: mozo.id }
  }
}
