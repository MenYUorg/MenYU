import { PrismaService } from '../prisma/prisma.service'
import { AppE2e, crearAppE2e } from '../test/app-e2e'
import { FixtureDeCaja, marcadorDeLaCorrida } from '../test/fixture-de-caja'

// B-20 de docs/calidad/revision-bugs: ROOT no puede dar de baja un restaurante (ni una marca) con un turno de caja abierto,
// porque con la baja el personal pierde el acceso y nadie podría cerrarlo. Lo que hace el service con el resultado lo cubren
// root-restaurantes.service.spec y root-marcas.service.spec, con un mock de Prisma. Acá, lo que un mock no puede probar: que las
// DOS consultas que usa (por restaurante y por marca, esta con un filtro por relación) devuelvan lo que hay que devolver contra
// Postgres de verdad.
//
// No se prueba la baja por HTTP a propósito: pediría una cuenta ROOT real, que un trigger de la base impide borrar (protege a la
// última), y quedaría una cuenta ROOT de más en cualquier base local donde se corran los e2e.

describe('Las consultas de la baja con un turno abierto, contra Postgres (e2e, B-20)', () => {
  let api: AppE2e
  let prisma: PrismaService
  let fx: FixtureDeCaja
  let owner = ''

  // Las mismas consultas que RootRestaurantesService.cambiarEstado y RootMarcasService.cambiarEstado
  const turnoAbiertoDelRestaurante = (restauranteId: string) =>
    prisma.turno.findFirst({ where: { restauranteId, cerradoEn: null }, select: { id: true } })
  const turnoAbiertoDeLaMarca = (marcaId: string) =>
    prisma.turno.findFirst({
      where: { cerradoEn: null, restaurante: { marcaId } },
      select: { restaurante: { select: { nombre: true } } },
    })

  /** Una marca con una sucursal, y su caja. */
  async function marcaConSucursal(nombreSucursal: string) {
    const marcaId = await fx.marca(`Marca ${nombreSucursal}`)
    const restauranteId = await fx.restaurante(marcaId, nombreSucursal)
    return { marcaId, restauranteId, cajaId: await fx.caja(restauranteId) }
  }

  beforeAll(async () => {
    api = await crearAppE2e()
    prisma = api.prisma
    fx = new FixtureDeCaja(prisma, marcadorDeLaCorrida('baja'))
    owner = await fx.usuario('OWNER', { marcaId: await fx.marca() })
  })

  afterAll(async () => {
    try {
      if (fx) await fx.limpiar()
    } finally {
      if (api) await api.cerrar()
    }
  })

  it('con un turno abierto, las dos consultas lo encuentran: la de la marca dice de qué sucursal es', async () => {
    const { marcaId, restauranteId, cajaId } = await marcaConSucursal('Costanera')
    await fx.turnoAbierto(restauranteId, owner, [cajaId])

    expect(await turnoAbiertoDelRestaurante(restauranteId)).toEqual({ id: expect.any(String) })
    expect(await turnoAbiertoDeLaMarca(marcaId)).toEqual({ restaurante: { nombre: 'Costanera' } })
  })

  it('un turno ya cerrado no cuenta: solo se miran los abiertos (cerrado_en IS NULL)', async () => {
    const { marcaId, restauranteId, cajaId } = await marcaConSucursal('Cerrado')
    await fx.turno(restauranteId, owner, { cerrado: true, cajas: [{ cajaId, cerrada: true }] })

    expect(await turnoAbiertoDelRestaurante(restauranteId)).toBeNull()
    expect(await turnoAbiertoDeLaMarca(marcaId)).toBeNull()
  })

  it('un turno abierto en la sucursal de OTRA marca no frena a esta', async () => {
    const otra = await marcaConSucursal('De otra marca')
    await fx.turnoAbierto(otra.restauranteId, owner, [otra.cajaId])
    const estaMarca = await marcaConSucursal('Sin turno')

    expect(await turnoAbiertoDelRestaurante(estaMarca.restauranteId)).toBeNull()
    expect(await turnoAbiertoDeLaMarca(estaMarca.marcaId)).toBeNull()
  })

  it('en una marca con dos sucursales, alcanza con que una tenga el turno abierto', async () => {
    const { marcaId, restauranteId } = await marcaConSucursal('Sin turno 2')
    const otraSucursal = await fx.restaurante(marcaId, 'Con turno')
    await fx.turnoAbierto(otraSucursal, owner, [await fx.caja(otraSucursal)])

    expect(await turnoAbiertoDelRestaurante(restauranteId)).toBeNull() // esta sucursal no tiene
    expect(await turnoAbiertoDeLaMarca(marcaId)).toEqual({ restaurante: { nombre: 'Con turno' } }) // pero la marca sí está ocupada
  })
})
