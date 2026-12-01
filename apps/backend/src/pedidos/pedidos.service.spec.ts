import { Test } from '@nestjs/testing'
import { BadRequestException, NotFoundException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { Prisma } from '@prisma/client'
import { PedidosService } from './pedidos.service'
import { PrismaService } from '../prisma/prisma.service'
import { MenyuGateway } from '../gateway/menyu.gateway'
import { AccesoService } from '../auth/supabase/acceso.service'
import { accesoDeTest, CUENTAS, MUNDO } from '../test/acceso-de-test'

const REST = MUNDO.REST_1

const mockPrisma = {
  pedido: { findUnique: jest.fn(), findMany: jest.fn() },
  sesionMesa: { findUnique: jest.fn() },
  mesa: { findUnique: jest.fn() },
  $transaction: jest.fn(),
}
const mockJwt = { verify: jest.fn(), sign: jest.fn() }
const mockGateway = {
  emitOrderEdited: jest.fn(),
  emitOrderNew: jest.fn(),
  emitOrderUpdated: jest.fn(),
  emitOrderUpdatedToSesion: jest.fn(),
}

function createTxMock() {
  return {
    // La edición escribe la sesión (si sigue activa) y mira los cobros aprobados dentro de su transacción (B-15)
    sesionMesa: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    pago: { count: jest.fn().mockResolvedValue(0) },
    pedidoItem: { update: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    pedido: { update: jest.fn(), findUniqueOrThrow: jest.fn().mockResolvedValue({ estado: 'pendiente', items: [] }) },
    pedidoEdicion: { create: jest.fn() },
    $queryRaw: jest.fn(),
  }
}

describe('PedidosService', () => {
  let service: PedidosService

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        PedidosService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: JwtService, useValue: mockJwt },
        { provide: MenyuGateway, useValue: mockGateway },
        { provide: AccesoService, useValue: accesoDeTest() },
      ],
    }).compile()

    service = module.get(PedidosService)
    jest.clearAllMocks()
  })

  describe('editarPedido', () => {
    const GERENTE = CUENTAS.GERENTE
    const DTO = {
      justificacion: 'El cliente se arrepintió',
      ediciones: [{ pedidoItemId: 'item-1', cantidadNueva: 1 }],
    }
    const pedidoBase = (pagos: { id: string }[]) => ({
      id: 'ped-1',
      sesionId: 'ses-1',
      estado: 'pendiente',
      mesa: { restauranteId: REST },
      sesion: { pagos },
      items: [
        { id: 'item-1', cantidad: 3, cantidadEditada: null, precioUnitario: 100, item: { nombre: 'Milanesa' } },
      ],
    })
    let tx: ReturnType<typeof createTxMock>

    beforeEach(() => {
      tx = createTxMock()
      mockPrisma.$transaction.mockImplementation((fn: any) => fn(tx))
    })

    it('sesión con un pago aprobado → 400 con el texto acordado y no toca el pedido', async () => {
      mockPrisma.pedido.findUnique.mockResolvedValueOnce(pedidoBase([{ id: 'pago-1' }]))

      const promesa = service.editarPedido('ped-1', DTO, GERENTE)

      await expect(promesa).rejects.toThrow(BadRequestException)
      await expect(promesa).rejects.toThrow(
        'La mesa ya tiene un cobro registrado y el pedido no puede editarse.',
      )
      expect(mockPrisma.$transaction).not.toHaveBeenCalled()
      expect(tx.pedidoItem.update).not.toHaveBeenCalled()
      expect(tx.pedidoEdicion.create).not.toHaveBeenCalled()
      expect(mockGateway.emitOrderEdited).not.toHaveBeenCalled()
    })

    it('sesión sin pagos aprobados → edita normalmente', async () => {
      const resultado = { id: 'ped-1', mesa: { numero: '5' }, items: [], ediciones: [] }
      mockPrisma.pedido.findUnique
        .mockResolvedValueOnce(pedidoBase([]))
        .mockResolvedValueOnce(resultado)

      const r = await service.editarPedido('ped-1', DTO, GERENTE)

      expect(tx.pedidoItem.update).toHaveBeenCalledWith({
        where: { id: 'item-1' },
        data: { cantidadEditada: 1 },
      })
      expect(tx.pedido.update).not.toHaveBeenCalled() // no se anula: queda 1 unidad
      expect(tx.pedidoEdicion.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          pedidoId: 'ped-1',
          usuarioId: GERENTE.id,
          mozoId: null,
          justificacion: 'El cliente se arrepintió',
        }),
      })
      expect(mockGateway.emitOrderEdited).toHaveBeenCalledWith(REST, r)
      expect(r).toMatchObject({ id: 'ped-1' })
    })

    // B-15: la lectura de los pagos de arriba es de antes de la transacción. Si el cobro de la mesa entra en el medio, la
    // edición cambiaba las cantidades de un pedido ya cobrado y el pago quedaba por un monto que no coincide con el total.
    describe('la mesa se cobra mientras se edita', () => {
      it('toma la sesión primero y recién después mira los cobros: así ve el que entró en el medio', async () => {
        mockPrisma.pedido.findUnique
          .mockResolvedValueOnce(pedidoBase([]))
          .mockResolvedValueOnce({ id: 'ped-1', mesa: { numero: '5' }, items: [], ediciones: [] })
        const orden: string[] = []
        tx.sesionMesa.updateMany.mockImplementation(async () => (orden.push('sesion'), { count: 1 }))
        tx.pago.count.mockImplementation(async () => (orden.push('cobros'), 0))
        tx.pedidoItem.update.mockImplementation(async () => (orden.push('edicion'), {}))

        await service.editarPedido('ped-1', DTO, GERENTE)

        expect(orden).toEqual(['sesion', 'cobros', 'edicion'])
        expect(tx.sesionMesa.updateMany).toHaveBeenCalledWith({
          where: { id: 'ses-1', estado: 'activa' },
          data: { estado: 'activa' },
        })
        expect(tx.pago.count).toHaveBeenCalledWith({ where: { sesionId: 'ses-1', estado: 'aprobado' } })
      })

      it('si el cobro entró en el medio, no edita nada, no audita y no avisa', async () => {
        mockPrisma.pedido.findUnique.mockResolvedValueOnce(pedidoBase([])) // cuando se leyó, todavía sin cobro
        tx.pago.count.mockResolvedValue(1) // y ya cobrado cuando se escribe

        const promesa = service.editarPedido('ped-1', DTO, GERENTE)

        await expect(promesa).rejects.toThrow('La mesa ya tiene un cobro registrado y el pedido no puede editarse.')
        expect(tx.pedidoItem.update).not.toHaveBeenCalled()
        expect(tx.pedidoEdicion.create).not.toHaveBeenCalled()
        expect(mockGateway.emitOrderEdited).not.toHaveBeenCalled()
      })
    })

    // B-18: el comensal veía las cantidades viejas hasta recargar. Ahora se entera en vivo, pero lo que le llega NO lleva la
    // edición: ahí van la justificación del mozo y su nombre, que son del personal. (Antes, cuando la edición dejaba el pedido
    // listo, `order:updated` le llevaba la edición completa a la sala de la mesa.)
    describe('el comensal se entera de que le editaron el pedido (B-18)', () => {
      const RESULTADO = {
        id: 'ped-1',
        sesionId: 'ses-1',
        estado: 'en_preparacion',
        mesa: { numero: '5' },
        items: [{ id: 'item-1', cantidad: 3, cantidadEditada: 1 }],
        // Una edición como la devuelve la base: la justificación y el editor son del personal
        ediciones: [
          {
            id: 'ed-1',
            justificacion: 'El cliente se arrepintió',
            creadoEn: new Date('2026-11-30T20:00:00Z'),
            usuarioId: 'u-1',
            mozoId: 'm-1',
            usuario: { nombre: 'Ana Mozo' },
            mozo: { nombre: 'Ana Mozo' },
            itemsEliminados: [],
          },
        ],
      }

      beforeEach(() => {
        mockPrisma.pedido.findUnique.mockResolvedValueOnce(pedidoBase([])).mockResolvedValueOnce(RESULTADO)
      })

      it('se lo avisa a la sala de su mesa con el pedido SIN las ediciones', async () => {
        await service.editarPedido('ped-1', DTO, GERENTE)

        expect(mockGateway.emitOrderUpdatedToSesion).toHaveBeenCalledTimes(1)
        const [sesionId, payload] = mockGateway.emitOrderUpdatedToSesion.mock.calls[0]
        expect(sesionId).toBe('ses-1')
        expect(payload).not.toHaveProperty('ediciones')
        expect(JSON.stringify(payload)).not.toContain('El cliente se arrepintió')
        expect(JSON.stringify(payload)).not.toContain('Ana Mozo')
        expect(payload).toMatchObject({ id: 'ped-1', items: [{ cantidad: 3, cantidadEditada: 1 }] })
      })

      it('el personal sigue recibiendo la edición completa por order:edited', async () => {
        await service.editarPedido('ped-1', DTO, GERENTE)

        // El personal recibe la edición completa (con la justificación y el editor)
        const [restauranteId, payload] = mockGateway.emitOrderEdited.mock.calls[0]
        expect(restauranteId).toBe(REST)
        expect(payload.ediciones).toHaveLength(1)
        expect(payload.ediciones[0]).toMatchObject({ justificacion: 'El cliente se arrepintió', editor: { nombre: 'Ana Mozo' } })
        expect(mockGateway.emitOrderUpdated).not.toHaveBeenCalled() // el pedido no se cerró: el aviso va solo a la mesa
      })

      it('si la edición deja el pedido listo, order:updated (que también llega a la mesa) va sin las ediciones', async () => {
        tx.pedido.findUniqueOrThrow.mockResolvedValue({ estado: 'en_preparacion', items: [] }) // nada pendiente: se cierra

        await service.editarPedido('ped-1', DTO, GERENTE)

        expect(mockGateway.emitOrderUpdated).toHaveBeenCalledTimes(1)
        const [restauranteId, payload] = mockGateway.emitOrderUpdated.mock.calls[0]
        expect(restauranteId).toBe(REST)
        expect(payload).not.toHaveProperty('ediciones')
        // y no se avisa dos veces a la mesa: ya la cubre order:updated
        expect(mockGateway.emitOrderUpdatedToSesion).not.toHaveBeenCalled()
      })

      it('la anulación de todo el pedido también se le avisa a la mesa', async () => {
        const anular = { justificacion: 'Se terminó el plato', ediciones: [{ pedidoItemId: 'item-1', cantidadNueva: 0 }] }

        await service.editarPedido('ped-1', anular, GERENTE)

        expect(mockGateway.emitOrderUpdatedToSesion).toHaveBeenCalledTimes(1)
      })
    })

    it('un mismo ítem dos veces en la edición se rechaza: la auditoría no quedaría con dos "antes" iguales', async () => {
      mockPrisma.pedido.findUnique.mockResolvedValueOnce(pedidoBase([]))

      const promesa = service.editarPedido(
        'ped-1',
        {
          justificacion: 'Se equivocó',
          ediciones: [
            { pedidoItemId: 'item-1', cantidadNueva: 2 },
            { pedidoItemId: 'item-1', cantidadNueva: 0 },
          ],
        },
        GERENTE,
      )

      await expect(promesa).rejects.toThrow(BadRequestException)
      expect(mockPrisma.$transaction).not.toHaveBeenCalled()
      expect(tx.pedidoEdicion.create).not.toHaveBeenCalled()
    })

    it('la consulta pide los pagos aprobados de la sesión y ya no navega asignaciones → comensal → pagos', async () => {
      mockPrisma.pedido.findUnique.mockResolvedValueOnce(pedidoBase([{ id: 'pago-1' }]))

      await service.editarPedido('ped-1', DTO, GERENTE).catch(() => undefined)

      const arg = mockPrisma.pedido.findUnique.mock.calls[0][0]
      expect(arg.include.sesion).toEqual({
        select: { pagos: { where: { estado: 'aprobado' }, select: { id: true } } },
      })
      expect(arg.include.items.include).not.toHaveProperty('asignaciones')
    })
  })

  describe('listarPorEstado', () => {
    // B-25: sin `estado`, Prisma ignora el filtro y devolvía todos los pedidos históricos del restaurante.
    it.each([[undefined], [''], ['cualquier-cosa']])('con estado %j responde 400 y no consulta la base', async (estado) => {
      await expect(service.listarPorEstado('rest-1', estado as unknown as string)).rejects.toThrow(BadRequestException)
      expect(mockPrisma.pedido.findMany).not.toHaveBeenCalled()
    })

    it.each(['pendiente', 'en_preparacion', 'listo', 'entregado', 'anulado'])('acepta el estado %s', async (estado) => {
      mockPrisma.pedido.findMany.mockResolvedValue([])
      await expect(service.listarPorEstado('rest-1', estado)).resolves.toEqual([])
    })

    const pedido = (id: string, pagos: { id: string }[], items: { id: string }[] = [{ id: 'i1' }]) => ({
      id,
      estado: 'listo',
      mesa: { numero: '5' },
      sesion: { pagos },
      items,
    })

    it('pagado es true si la sesión tiene un pago aprobado, false si no, y false si el pedido no tiene ítems', async () => {
      mockPrisma.pedido.findMany.mockResolvedValue([
        pedido('p-cobrado', [{ id: 'pago-1' }]),
        pedido('p-abierto', []),
        pedido('p-vacio', [{ id: 'pago-1' }], []),
      ])

      const r = await service.listarPorEstado('rest-1', 'listo')

      expect(r.map((p) => [p.id, p.pagado])).toEqual([
        ['p-cobrado', true],
        ['p-abierto', false],
        ['p-vacio', false],
      ])
    })

    it('la respuesta no expone la sesión y la consulta ya no pide asignaciones', async () => {
      mockPrisma.pedido.findMany.mockResolvedValue([pedido('p1', [])])

      const [r] = await service.listarPorEstado('rest-1', 'listo')

      expect(r).not.toHaveProperty('sesion')
      expect(r).toHaveProperty('pagado')
      const arg = mockPrisma.pedido.findMany.mock.calls[0][0]
      expect(arg.include.sesion).toEqual({
        select: { pagos: { where: { estado: 'aprobado' }, select: { id: true } } },
      })
      expect(arg.include.items.include).not.toHaveProperty('asignaciones')
    })
  })

  // ── Precio de cobro: descuentos ────────────────────────────────────────────────
  //
  // confirmar (comensal) y crearStaff (mozo o gerente) arman el precioUnitario que queda guardado en el
  // pedido: parten del precio vigente (con descuento si el ítem lo tiene) y los extras se cobran a precio
  // normal. Quitar un ingrediente no cambia el precio en ninguno de los dos (confirmar lo restaba, sin tope de cantidad:
  // B-08 de docs/calidad/revision-bugs).

  describe('precio de cobro con descuentos', () => {
    const ITEM_EN_BD = {
      id: 'item-1',
      restauranteId: 'rest-1',
      precioBase: new Prisma.Decimal('1500.00'),
      precioDescuento: null as number | null,
    }
    const ING_QUESO = {
      id: 'ii-queso',
      itemId: 'item-1',
      esAgregable: true,
      esRemovible: true,
      precioExtra: new Prisma.Decimal('150.00'),
      cantidadMax: 3,
    }

    function createTxPedidoMock() {
      return {
        sesionMesa: {
          findUnique: jest.fn().mockResolvedValue({ id: 'ses-1', estado: 'activa', mesa: { restaurante: { activo: true, marca: { activo: true } } } }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        itemMenu: { findFirst: jest.fn() },
        itemIngrediente: { findUnique: jest.fn().mockResolvedValue(ING_QUESO) },
        pedido: { create: jest.fn().mockResolvedValue({ id: 'ped-1', mesa: { numero: '5' }, items: [] }) },
      }
    }

    // precioUnitario de cada ítem que se mandó a crear
    const precioGuardado = (tx: ReturnType<typeof createTxPedidoMock>): number[] =>
      tx.pedido.create.mock.calls[0][0].data.items.create.map((i: { precioUnitario: number }) => i.precioUnitario)

    const mods = (accion: 'AGREGAR' | 'QUITAR', cantidad: number) => [
      { itemIngredienteId: 'ii-queso', accion, cantidad },
    ]
    const dtoConItem = (cantidad = 1, modificaciones?: ReturnType<typeof mods>) => ({
      sesionId: 'ses-1',
      mesaId: 'mesa-1',
      items: [{ itemId: 'item-1', cantidad, ...(modificaciones ? { mods: modificaciones } : {}) }],
    })

    describe('confirmar (comensal)', () => {
      const CLIENTE = { sub: 'cli-1', tipo: 'cliente', sesionId: 'ses-1', mesaId: 'mesa-1', restauranteId: 'rest-1' }
      let tx: ReturnType<typeof createTxPedidoMock>

      beforeEach(() => {
        tx = createTxPedidoMock()
        mockJwt.verify.mockReturnValue(CLIENTE)
        mockPrisma.$transaction.mockImplementation((fn: any) => fn(tx))
      })

      it('sin descuento se cobra el precio base, como antes', async () => {
        tx.itemMenu.findFirst.mockResolvedValue(ITEM_EN_BD)

        await service.confirmar('Bearer token', dtoConItem(2))

        expect(precioGuardado(tx)).toEqual([1500])
      })

      it('con descuento se cobra el precio con descuento', async () => {
        tx.itemMenu.findFirst.mockResolvedValue({ ...ITEM_EN_BD, precioDescuento: 1200 })

        await service.confirmar('Bearer token', dtoConItem(2))

        expect(precioGuardado(tx)).toEqual([1200])
      })

      it('un extra agregado se suma a precio normal sobre el precio con descuento', async () => {
        tx.itemMenu.findFirst.mockResolvedValue({ ...ITEM_EN_BD, precioDescuento: 1200 })

        await service.confirmar('Bearer token', dtoConItem(1, mods('AGREGAR', 2)))

        expect(precioGuardado(tx)).toEqual([1500]) // 1200 + 150 × 2
      })

      // B-08: antes restaba el extra al quitar, y con una cantidad grande el precio quedaba negativo y se llevaba puesto el
      // total de la mesa. Quitar no cambia el precio (como en POST /orders y en el pedido del salón).
      it('quitar un ingrediente no altera el precio, ni con descuento', async () => {
        tx.itemMenu.findFirst.mockResolvedValue({ ...ITEM_EN_BD, precioDescuento: 1200 })

        await service.confirmar('Bearer token', dtoConItem(1, mods('QUITAR', 1)))

        expect(precioGuardado(tx)).toEqual([1200])
      })

      it('quitar con una cantidad enorme (el ataque de B-08) se rechaza: ya no deja un precio negativo', async () => {
        tx.itemMenu.findFirst.mockResolvedValue(ITEM_EN_BD)

        await expect(service.confirmar('Bearer token', dtoConItem(1, mods('QUITAR', 1000)))).rejects.toThrow(BadRequestException)
        expect(tx.pedido.create).not.toHaveBeenCalled()
        expect(mockGateway.emitOrderNew).not.toHaveBeenCalled()
      })

      it.each([
        ['más unidades que el máximo del ingrediente (3)', 4],
        ['0 unidades', 0],
        ['una cantidad con decimales', 1.5],
      ])('agregar %s se rechaza', async (_caso, cantidad) => {
        tx.itemMenu.findFirst.mockResolvedValue(ITEM_EN_BD)

        await expect(service.confirmar('Bearer token', dtoConItem(1, mods('AGREGAR', cantidad)))).rejects.toThrow(BadRequestException)
        expect(tx.pedido.create).not.toHaveBeenCalled()
      })

      it('el mismo ingrediente dos veces en un plato se rechaza con 400', async () => {
        tx.itemMenu.findFirst.mockResolvedValue(ITEM_EN_BD)
        const repetido = [...mods('AGREGAR', 1), ...mods('QUITAR', 1)]

        await expect(service.confirmar('Bearer token', dtoConItem(1, repetido))).rejects.toThrow(BadRequestException)
      })

      it('un plato dado de baja (no disponible) no se pide: la consulta filtra por `disponible`', async () => {
        tx.itemMenu.findFirst.mockResolvedValue(null)

        await expect(service.confirmar('Bearer token', dtoConItem())).rejects.toThrow(NotFoundException)
        expect(tx.itemMenu.findFirst).toHaveBeenCalledWith({ where: { id: 'item-1', restauranteId: 'rest-1', disponible: true } })
      })

      // B-15: el chequeo de sesión activa de más arriba es una lectura sin lock; si el salón cierra la mesa entre esa lectura
      // y el insert, el pedido entraba a una mesa cobrada. Ahora toma la sesión (solo si sigue activa) en la transacción.
      it('si la mesa se cerró entre el chequeo y la transacción, no crea el pedido ni avisa a cocina', async () => {
        tx.itemMenu.findFirst.mockResolvedValue(ITEM_EN_BD)
        tx.sesionMesa.updateMany.mockResolvedValue({ count: 0 })

        await expect(service.confirmar('Bearer token', dtoConItem())).rejects.toThrow(new BadRequestException('La sesión no está activa'))
        expect(tx.pedido.create).not.toHaveBeenCalled()
        expect(mockGateway.emitOrderNew).not.toHaveBeenCalled()
        expect(tx.sesionMesa.updateMany).toHaveBeenCalledWith({ where: { id: 'ses-1', estado: 'activa' }, data: { estado: 'activa' } })
      })

      it('un descuento guardado que no es válido contra el precio base se ignora: se cobra el base', async () => {
        tx.itemMenu.findFirst.mockResolvedValue({ ...ITEM_EN_BD, precioDescuento: 1500 })

        await service.confirmar('Bearer token', dtoConItem())

        expect(precioGuardado(tx)).toEqual([1500])
      })

      it('emite el pedido nuevo al restaurante', async () => {
        tx.itemMenu.findFirst.mockResolvedValue({ ...ITEM_EN_BD, precioDescuento: 1200 })

        await service.confirmar('Bearer token', dtoConItem())

        expect(mockGateway.emitOrderNew).toHaveBeenCalledWith('rest-1', expect.objectContaining({ id: 'ped-1' }))
      })
    })

    describe('crearStaff (el salón)', () => {
      const MOZO = CUENTAS.MOZO
      let tx: ReturnType<typeof createTxPedidoMock>

      beforeEach(() => {
        tx = createTxPedidoMock()
        mockPrisma.sesionMesa.findUnique.mockResolvedValue({ id: 'ses-1', mesaId: 'mesa-1', estado: 'activa' })
        mockPrisma.mesa.findUnique.mockResolvedValue({ id: 'mesa-1', restauranteId: REST })
        mockPrisma.$transaction.mockImplementation((fn: any) => fn(tx))
      })

      it('sin descuento se cobra el precio base, como antes', async () => {
        tx.itemMenu.findFirst.mockResolvedValue(ITEM_EN_BD)

        await service.crearStaff(dtoConItem(2), MOZO)

        expect(precioGuardado(tx)).toEqual([1500])
      })

      it('con descuento se cobra el precio con descuento', async () => {
        tx.itemMenu.findFirst.mockResolvedValue({ ...ITEM_EN_BD, precioDescuento: 1200 })

        await service.crearStaff(dtoConItem(2), MOZO)

        expect(precioGuardado(tx)).toEqual([1200])
      })

      it('un extra agregado se suma a precio normal sobre el precio con descuento', async () => {
        tx.itemMenu.findFirst.mockResolvedValue({ ...ITEM_EN_BD, precioDescuento: 1200 })

        await service.crearStaff(dtoConItem(1, mods('AGREGAR', 2)), MOZO)

        expect(precioGuardado(tx)).toEqual([1500]) // 1200 + 150 × 2
      })

      it('quitar un ingrediente no altera el precio, como antes', async () => {
        tx.itemMenu.findFirst.mockResolvedValue({ ...ITEM_EN_BD, precioDescuento: 1200 })

        await service.crearStaff(dtoConItem(1, mods('QUITAR', 1)), MOZO)

        expect(precioGuardado(tx)).toEqual([1200])
      })

      it('un descuento guardado que no es válido contra el precio base se ignora: se cobra el base', async () => {
        tx.itemMenu.findFirst.mockResolvedValue({ ...ITEM_EN_BD, precioDescuento: 1600 })

        await service.crearStaff(dtoConItem(), MOZO)

        expect(precioGuardado(tx)).toEqual([1500])
      })

      it('agregar más unidades que el máximo del ingrediente se rechaza, como en el pedido del comensal', async () => {
        tx.itemMenu.findFirst.mockResolvedValue(ITEM_EN_BD)

        await expect(service.crearStaff(dtoConItem(1, mods('AGREGAR', 4)), MOZO)).rejects.toThrow(BadRequestException)
        expect(tx.pedido.create).not.toHaveBeenCalled()
      })

      it('un plato dado de baja (no disponible) no se pide: la consulta filtra por `disponible`', async () => {
        tx.itemMenu.findFirst.mockResolvedValue(null)

        await expect(service.crearStaff(dtoConItem(), MOZO)).rejects.toThrow(NotFoundException)
        expect(tx.itemMenu.findFirst).toHaveBeenCalledWith({ where: { id: 'item-1', restauranteId: REST, disponible: true } })
      })

      it('si la mesa se cerró entre el chequeo y la transacción (B-15), no crea el pedido ni avisa a cocina', async () => {
        tx.itemMenu.findFirst.mockResolvedValue(ITEM_EN_BD)
        tx.sesionMesa.updateMany.mockResolvedValue({ count: 0 })

        await expect(service.crearStaff(dtoConItem(), MOZO)).rejects.toThrow(new BadRequestException('La sesión no está activa'))
        expect(tx.pedido.create).not.toHaveBeenCalled()
        expect(mockGateway.emitOrderNew).not.toHaveBeenCalled()
      })
    })
  })

  // El ítem del pedido guarda la comanda que tenía su plato al pedirse: cada ítem lleva la suya.
  describe('comanda del plato en el ítem del pedido', () => {
    const PLATOS: Record<string, object> = {
      'item-con-comanda': { id: 'item-con-comanda', restauranteId: 'rest-1', precioBase: new Prisma.Decimal('1500.00'), precioDescuento: null, comandaId: 'comanda-1' },
      'item-sin-comanda': { id: 'item-sin-comanda', restauranteId: 'rest-1', precioBase: new Prisma.Decimal('800.00'), precioDescuento: null, comandaId: null },
    }
    const dto = {
      sesionId: 'ses-1',
      mesaId: 'mesa-1',
      items: [
        { itemId: 'item-con-comanda', cantidad: 1 },
        { itemId: 'item-sin-comanda', cantidad: 1 },
      ],
    }
    let tx: any

    beforeEach(() => {
      tx = {
        sesionMesa: {
          findUnique: jest.fn().mockResolvedValue({ id: 'ses-1', estado: 'activa', mesa: { restaurante: { activo: true, marca: { activo: true } } } }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        itemMenu: { findFirst: jest.fn(({ where }: any) => Promise.resolve(PLATOS[where.id])) },
        itemIngrediente: { findUnique: jest.fn() },
        pedido: { create: jest.fn().mockResolvedValue({ id: 'ped-1', mesa: { numero: '5' }, items: [] }) },
      }
      mockPrisma.$transaction.mockImplementation((fn: any) => fn(tx))
    })

    const creados = (): any[] => tx.pedido.create.mock.calls[0][0].data.items.create

    it('confirmar (comensal): cada ítem guarda la comanda de su plato', async () => {
      mockJwt.verify.mockReturnValue({ sub: 'cli-1', tipo: 'cliente', sesionId: 'ses-1', mesaId: 'mesa-1', restauranteId: 'rest-1' })

      await service.confirmar('Bearer token', dto)

      expect(creados()).toHaveLength(2)
      expect(creados()[0]).toEqual(expect.objectContaining({ itemId: 'item-con-comanda', comandaId: 'comanda-1' }))
      expect(creados()[1]).toEqual(expect.objectContaining({ itemId: 'item-sin-comanda', comandaId: null }))
    })

    it('crearStaff (el salón): cada ítem guarda la comanda de su plato', async () => {
      mockPrisma.sesionMesa.findUnique.mockResolvedValue({ id: 'ses-1', mesaId: 'mesa-1', estado: 'activa' })
      mockPrisma.mesa.findUnique.mockResolvedValue({ id: 'mesa-1', restauranteId: REST })

      await service.crearStaff(dto, CUENTAS.MOZO)

      expect(creados()).toHaveLength(2)
      expect(creados()[0]).toEqual(expect.objectContaining({ itemId: 'item-con-comanda', comandaId: 'comanda-1' }))
      expect(creados()[1]).toEqual(expect.objectContaining({ itemId: 'item-sin-comanda', comandaId: null }))
    })
  })
})
