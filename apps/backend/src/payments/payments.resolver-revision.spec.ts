import { ConflictException, NotFoundException } from '@nestjs/common'
import { DivisionService } from '../comensales/division.service'
import { AccesoService } from '../auth/supabase/acceso.service'
import { MenyuGateway } from '../gateway/menyu.gateway'
import { PrismaService } from '../prisma/prisma.service'
import { CUENTAS } from '../test/acceso-de-test'
import { MercadoPagoOAuthService } from './mercado-pago-oauth.service'
import { PaymentsService } from './payments.service'
import { MercadoPagoProvider } from './providers/mercado-pago.provider'

// Marcar como resuelto un pago para revisión: solo registra quién y cuándo.
const prisma = { pago: { findFirst: jest.fn(), updateMany: jest.fn() } }
const PAGO = 'pago-1'
const REST = 'rest-1'

describe('PaymentsService.resolverRevisionDePago', () => {
  let service: PaymentsService

  beforeEach(() => {
    jest.resetAllMocks()
    service = new PaymentsService(
      prisma as unknown as PrismaService,
      {} as MenyuGateway,
      {} as MercadoPagoProvider,
      {} as MercadoPagoOAuthService,
      {} as DivisionService,
      {} as AccesoService,
    )
    prisma.pago.findFirst.mockResolvedValue({ requiereRevision: true, revisionResueltaEn: null })
    prisma.pago.updateMany.mockResolvedValue({ count: 1 })
  })

  it('registra cuándo, quién (la cuenta que llama) y la nota, sin tocar requiereRevision ni nada del pago', async () => {
    const res = await service.resolverRevisionDePago(PAGO, REST, '  Devolví la plata  ', CUENTAS.OWNER_A)

    expect(res).toEqual({ ok: true })
    expect(prisma.pago.updateMany).toHaveBeenCalledWith({
      where: { id: PAGO, requiereRevision: true, revisionResueltaEn: null },
      data: { revisionResueltaEn: expect.any(Date), revisionResueltaPorUsuarioId: CUENTAS.OWNER_A.id, revisionNota: 'Devolví la plata' },
    })
    const { data } = prisma.pago.updateMany.mock.calls[0][0]
    expect(Object.keys(data).sort()).toEqual(['revisionNota', 'revisionResueltaEn', 'revisionResueltaPorUsuarioId'])
  })

  it.each([undefined, '', '   '])('sin nota (%p) guarda null', async (nota) => {
    await service.resolverRevisionDePago(PAGO, REST, nota, CUENTAS.GERENTE)

    expect(prisma.pago.updateMany.mock.calls[0][0].data.revisionNota).toBeNull()
  })

  it('busca el pago dentro del restaurante pedido: uno de otro restaurante (o inexistente) es 404 y no escribe', async () => {
    prisma.pago.findFirst.mockResolvedValue(null)

    await expect(service.resolverRevisionDePago(PAGO, REST, undefined, CUENTAS.OWNER_A)).rejects.toThrow(NotFoundException)

    expect(prisma.pago.findFirst).toHaveBeenCalledWith({
      where: { id: PAGO, sesion: { mesa: { restauranteId: REST } } },
      select: { requiereRevision: true, revisionResueltaEn: true },
    })
    expect(prisma.pago.updateMany).not.toHaveBeenCalled()
  })

  it('ya resuelto: 409 y no vuelve a escribir (no pisa quién ni la nota)', async () => {
    prisma.pago.findFirst.mockResolvedValue({ requiereRevision: true, revisionResueltaEn: new Date() })

    await expect(service.resolverRevisionDePago(PAGO, REST, 'otra', CUENTAS.OWNER_A)).rejects.toThrow(
      new ConflictException('Este pago ya estaba resuelto'),
    )

    expect(prisma.pago.updateMany).not.toHaveBeenCalled()
  })

  it('un pago que no estaba marcado para revisión: 409 y no escribe', async () => {
    prisma.pago.findFirst.mockResolvedValue({ requiereRevision: false, revisionResueltaEn: null })

    await expect(service.resolverRevisionDePago(PAGO, REST, undefined, CUENTAS.OWNER_A)).rejects.toThrow(
      new ConflictException('Este pago no estaba marcado para revisión'),
    )

    expect(prisma.pago.updateMany).not.toHaveBeenCalled()
  })

  it('si otro lo resolvió entre la lectura y la escritura (count 0), 409', async () => {
    prisma.pago.updateMany.mockResolvedValue({ count: 0 })

    await expect(service.resolverRevisionDePago(PAGO, REST, undefined, CUENTAS.OWNER_A)).rejects.toThrow(
      new ConflictException('Este pago ya estaba resuelto'),
    )
  })
})
