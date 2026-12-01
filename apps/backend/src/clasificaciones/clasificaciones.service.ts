import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { ADMINISTRACION } from '../auth/roles-del-personal'
import { AccesoService } from '../auth/supabase/acceso.service'
import { UsuarioAutenticado } from '../auth/supabase/usuario-autenticado'

@Injectable()
export class ClasificacionesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly acceso: AccesoService,
  ) {}

  async findAll(restauranteId: string) {
    // La ruta es pública: sin el parámetro, o con uno repetido, la consulta fallaba con 500 (B-54)
    if (typeof restauranteId !== 'string' || !restauranteId) throw new BadRequestException('Falta el restaurante (restauranteId)')
    const restaurante = await this.prisma.restaurante.findUnique({
      where: { id: restauranteId },
      select: { id: true },
    })
    if (!restaurante) throw new NotFoundException('Restaurante no encontrado')

    return this.prisma.clasificacionDieta.findMany({
      orderBy: { nombre: 'asc' },
    })
  }

  // El catálogo es global: cualquier OWNER o GERENTE crea una clasificación, pero solo la renombra o la borra si ningún local
  // ajeno la usa (B-45): son las etiquetas de dieta que ven los comensales.

  async create(nombre: string, usuario: UsuarioAutenticado) {
    await this.acceso.exigirAlgunRol(usuario.id, ADMINISTRACION)

    const normalizado = nombre.trim()
    const existing = await this.prisma.clasificacionDieta.findFirst({
      where: { nombre: { equals: normalizado, mode: 'insensitive' } },
    })
    if (existing) throw new ConflictException(`Ya existe la clasificación "${normalizado}"`)

    return this.prisma.clasificacionDieta.create({ data: { nombre: normalizado } })
  }

  async update(id: string, nombre: string, usuario: UsuarioAutenticado) {
    await this.acceso.exigirAlgunRol(usuario.id, ADMINISTRACION)
    await this.getOrThrow(id)
    await this.exigirQueNoLaUseOtroLocal(id, usuario)

    const normalizado = nombre.trim()
    const existing = await this.prisma.clasificacionDieta.findFirst({
      where: { nombre: { equals: normalizado, mode: 'insensitive' }, id: { not: id } },
    })
    if (existing) throw new ConflictException(`Ya existe la clasificación "${normalizado}"`)

    return this.prisma.clasificacionDieta.update({ where: { id }, data: { nombre: normalizado } })
  }

  async remove(id: string, usuario: UsuarioAutenticado) {
    await this.acceso.exigirAlgunRol(usuario.id, ADMINISTRACION)
    await this.getOrThrow(id)
    await this.exigirQueNoLaUseOtroLocal(id, usuario)

    const enUso = await this.prisma.itemClasificacion.count({ where: { clasificacionId: id } })
    if (enUso > 0) {
      throw new ConflictException(
        `No se puede eliminar: la clasificación está asignada a ${enUso} ítem(s). Desasignala primero.`,
      )
    }

    await this.prisma.clasificacionDieta.delete({ where: { id } })
  }

  // ── Asignación a ítems ─────────────────────────────────────────────────

  async addToItem(itemId: string, clasificacionId: string, usuario: UsuarioAutenticado) {
    const item = await this.prisma.itemMenu.findUnique({ where: { id: itemId } })
    if (!item) throw new NotFoundException('Ítem no encontrado')

    await this.acceso.exigirRol(usuario.id, item.restauranteId, ADMINISTRACION)

    await this.getOrThrow(clasificacionId)

    const yaAsignada = await this.prisma.itemClasificacion.findUnique({
      where: { itemId_clasificacionId: { itemId, clasificacionId } },
    })
    if (yaAsignada) throw new ConflictException('Esa clasificación ya está asignada a este ítem')

    await this.prisma.itemClasificacion.create({ data: { itemId, clasificacionId } })

    return this.prisma.itemMenu.findUnique({
      where: { id: itemId },
      include: { clasificaciones: { include: { clasificacion: true } } },
    })
  }

  async removeFromItem(itemId: string, clasificacionId: string, usuario: UsuarioAutenticado) {
    const item = await this.prisma.itemMenu.findUnique({ where: { id: itemId } })
    if (!item) throw new NotFoundException('Ítem no encontrado')

    await this.acceso.exigirRol(usuario.id, item.restauranteId, ADMINISTRACION)

    const asignacion = await this.prisma.itemClasificacion.findUnique({
      where: { itemId_clasificacionId: { itemId, clasificacionId } },
    })
    if (!asignacion) throw new NotFoundException('Esa clasificación no está asignada a este ítem')

    await this.prisma.itemClasificacion.delete({
      where: { itemId_clasificacionId: { itemId, clasificacionId } },
    })
  }

  // ── Helpers ────────────────────────────────────────────────────────────

  /** 403 si la usa en algún plato un restaurante que quien pide no administra. */
  private async exigirQueNoLaUseOtroLocal(id: string, usuario: UsuarioAutenticado): Promise<void> {
    const usan = await this.prisma.restaurante.findMany({
      where: { items: { some: { clasificaciones: { some: { clasificacionId: id } } } } },
      select: { id: true },
    })
    for (const restaurante of usan) {
      const roles = await this.acceso.rolesEnRestaurante(usuario.id, restaurante.id)
      if (!roles.some((rol) => ADMINISTRACION.includes(rol))) {
        throw new ForbiddenException('Otros locales usan esta clasificación: no se puede cambiar ni borrar')
      }
    }
  }

  private async getOrThrow(id: string) {
    const c = await this.prisma.clasificacionDieta.findUnique({ where: { id } })
    if (!c) throw new NotFoundException('Clasificación no encontrada')
    return c
  }
}
