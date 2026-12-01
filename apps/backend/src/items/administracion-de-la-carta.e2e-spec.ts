import { randomUUID } from 'crypto'
import { PrismaService } from '../prisma/prisma.service'
import { StorageService } from '../storage/storage.service'
import { AppE2e, crearAppE2e } from '../test/app-e2e'
import { FixtureDeCaja, marcadorDeLaCorrida } from '../test/fixture-de-caja'
import { limpiarCartaYSalon } from '../test/limpiar-carta'

// Las operaciones del panel sobre la carta y los datos del local, contra la base (B-64, B-65, B-75 a B-77 y B-79 de
// docs/calidad/revision-bugs). El Storage es un doble: nada sale a internet.

const NULO = String.fromCharCode(0)

describe('Administración de la carta', () => {
  let api: AppE2e
  let prisma: PrismaService
  let fx: FixtureDeCaja
  let owner = ''
  let marca = ''
  let rest = ''
  const storage = { uploadFile: jest.fn(), deleteFile: jest.fn() }

  beforeAll(async () => {
    api = await crearAppE2e({ reemplazos: [{ proveedor: StorageService, valor: storage }] })
    prisma = api.prisma
    fx = new FixtureDeCaja(prisma, marcadorDeLaCorrida('carta'))
    marca = await fx.marca()
    owner = await fx.usuario('OWNER', { marcaId: marca })
    rest = await fx.restaurante(marca)
  })

  beforeEach(() => {
    storage.uploadFile.mockReset().mockResolvedValue('https://storage.test/menu-items/plato')
    storage.deleteFile.mockReset().mockResolvedValue(undefined)
  })

  afterAll(async () => {
    if (!api) return
    await limpiarCartaYSalon(prisma, fx)
    await api.cerrar()
  })

  const comoDueno = (metodo: 'get' | 'post' | 'patch' | 'put' | 'delete', ruta: string, body?: object) =>
    api.pedir(metodo, ruta, { usuarioId: owner, body })

  const unico = () => randomUUID().slice(0, 8)
  const categoria = () => prisma.categoriaMenu.create({ data: { restauranteId: rest, nombre: `Cat ${unico()}` } })
  const plato = (datos: { categoriaId?: string; imagenUrl?: string } = {}) =>
    prisma.itemMenu.create({ data: { restauranteId: rest, nombre: `Plato ${unico()}`, precioBase: 1000, ...datos } })
  async function platoConIngrediente() {
    const item = await plato()
    const ingrediente = await prisma.ingrediente.create({ data: { restauranteId: rest, nombre: `Ing ${unico()}` } })
    const asociacion = await prisma.itemIngrediente.create({
      data: { itemId: item.id, ingredienteId: ingrediente.id, esOriginal: true, cantidad: 1, esRemovible: true, cantidadMax: 3 },
    })
    return { item, ingrediente, asociacion }
  }

  describe('borrar una categoría (B-64)', () => {
    it('con platos responde 409, dice cuántos tiene y no borra nada', async () => {
      const cat = await categoria()
      const uno = await plato({ categoriaId: cat.id })
      await plato({ categoriaId: cat.id })

      const res = await comoDueno('delete', `/categorias/${cat.id}`)

      expect(res.status).toBe(409)
      expect(res.body.message).toBe('La categoría tiene 2 platos. Pasalos a otra categoría antes de borrarla.')
      expect((await prisma.itemMenu.findUniqueOrThrow({ where: { id: uno.id } })).categoriaId).toBe(cat.id)
    })

    it('vacía se borra', async () => {
      const cat = await categoria()

      expect((await comoDueno('delete', `/categorias/${cat.id}`)).status).toBe(204)
      expect(await prisma.categoriaMenu.findUnique({ where: { id: cat.id } })).toBeNull()
    })
  })

  describe('borrar un plato (B-65)', () => {
    it('nunca pedido, con ingredientes y clasificaciones: se borra con ellos, y el ingrediente queda', async () => {
      const { item, ingrediente } = await platoConIngrediente()
      const clasificacion = await prisma.clasificacionDieta.create({ data: { nombre: `${fx.marcador}${unico()}` } })
      await prisma.itemClasificacion.create({ data: { itemId: item.id, clasificacionId: clasificacion.id } })

      const res = await comoDueno('delete', `/items/${item.id}`)

      expect(res.status).toBe(204)
      expect(await prisma.itemMenu.findUnique({ where: { id: item.id } })).toBeNull()
      expect(await prisma.itemIngrediente.count({ where: { itemId: item.id } })).toBe(0)
      expect(await prisma.ingrediente.findUnique({ where: { id: ingrediente.id } })).not.toBeNull()
    })

    it('con foto, también borra el archivo', async () => {
      const item = await plato({ imagenUrl: 'https://storage.test/menu-items/x' })

      await comoDueno('delete', `/items/${item.id}`)

      expect(storage.deleteFile).toHaveBeenCalledWith('menu-items', `${rest}/${item.id}`)
    })

    it('si el Storage falla, el plato se borra igual', async () => {
      const item = await plato({ imagenUrl: 'https://storage.test/menu-items/x' })
      storage.deleteFile.mockRejectedValue(new Error('sin Storage'))

      expect((await comoDueno('delete', `/items/${item.id}`)).status).toBe(204)
    })
  })

  describe('cantidades de un ingrediente (B-77)', () => {
    it('la mínima no puede superar a la máxima, ni al agregarlo ni al cambiar una sola', async () => {
      const { item, asociacion } = await platoConIngrediente()
      const otro = await prisma.ingrediente.create({ data: { restauranteId: rest, nombre: `Ing ${unico()}` } })

      const alta = await comoDueno('post', `/items/${item.id}/ingredientes`, {
        ingredienteId: otro.id, esOriginal: false, cantidad: 1, cantidadMin: 5, cantidadMax: 1,
      })
      const cambio = await comoDueno('patch', `/items/${item.id}/ingredientes/${asociacion.id}`, { cantidadMin: 4 })

      expect(alta.status).toBe(400)
      expect(cambio.status).toBe(400)
      expect(cambio.body.message).toBe('La cantidad mínima no puede ser mayor que la máxima')
      expect((await prisma.itemIngrediente.findUniqueOrThrow({ where: { id: asociacion.id } })).cantidadMin).toBe(0)
    })
  })

  describe('datos que no sirven responden 400, no 500 (B-75)', () => {
    let ids: { categoria: string; item: string; ingrediente: string; asociacion: string; mesa: string; mozo: string }

    beforeAll(async () => {
      const { item, ingrediente, asociacion } = await platoConIngrediente()
      ids = {
        categoria: (await categoria()).id,
        item: item.id,
        ingrediente: ingrediente.id,
        asociacion: asociacion.id,
        mesa: (await fx.mesa(rest)).id,
        mozo: await fx.mozo(rest),
      }
    })

    type Caso = [string, 'post' | 'patch', () => string, () => object]
    const casos: Caso[] = [
      ['carácter nulo en una categoría', 'post', () => '/categorias', () => ({ nombre: `a${NULO}`, restauranteId: rest })],
      ['orden de categoría enorme', 'post', () => '/categorias', () => ({ nombre: 'x', restauranteId: rest, orden: 3000000000 })],
      ['nombre de categoría null', 'patch', () => `/categorias/${ids.categoria}`, () => ({ nombre: null })],
      ['orden de categoría null', 'patch', () => `/categorias/${ids.categoria}`, () => ({ orden: null })],
      ['carácter nulo en un ingrediente', 'post', () => '/ingredientes', () => ({ nombre: `a${NULO}`, restauranteId: rest })],
      ['nombre de ingrediente null', 'patch', () => `/ingredientes/${ids.ingrediente}`, () => ({ nombre: null })],
      ['alérgeno null', 'patch', () => `/ingredientes/${ids.ingrediente}`, () => ({ esAlergeno: null })],
      ['carácter nulo en un plato', 'post', () => '/items', () => ({ nombre: `a${NULO}`, restauranteId: rest, precioBase: 1 })],
      ['carácter nulo en la descripción', 'post', () => '/items', () => ({ nombre: 'y', restauranteId: rest, precioBase: 1, descripcion: `a${NULO}` })],
      ['precio enorme', 'post', () => '/items', () => ({ nombre: 'z', restauranteId: rest, precioBase: 1000000000 })],
      ['nombre de plato null', 'patch', () => `/items/${ids.item}`, () => ({ nombre: null })],
      ['precio null', 'patch', () => `/items/${ids.item}`, () => ({ precioBase: null })],
      ['disponible null', 'patch', () => `/items/${ids.item}`, () => ({ disponible: null })],
      ['cantidad enorme', 'patch', () => `/items/${ids.item}/ingredientes/${ids.asociacion}`, () => ({ cantidad: 10000000000 })],
      ['precio extra enorme', 'patch', () => `/items/${ids.item}/ingredientes/${ids.asociacion}`, () => ({ precioExtra: 1000000000000 })],
      ['precio extra con tres decimales', 'patch', () => `/items/${ids.item}/ingredientes/${ids.asociacion}`, () => ({ precioExtra: 0.005 })],
      ['máxima enorme', 'patch', () => `/items/${ids.item}/ingredientes/${ids.asociacion}`, () => ({ cantidadMax: 3000000000 })],
      ['removible null', 'patch', () => `/items/${ids.item}/ingredientes/${ids.asociacion}`, () => ({ esRemovible: null })],
      ['carácter nulo en una mesa', 'post', () => '/mesas', () => ({ numero: `a${NULO}`, restauranteId: rest })],
      ['número de mesa null', 'patch', () => `/mesas/${ids.mesa}`, () => ({ numero: null })],
      ['estado de mesa null', 'patch', () => `/mesas/${ids.mesa}`, () => ({ estado: null })],
      ['nombre de mozo null', 'patch', () => `/mozos/${ids.mozo}`, () => ({ nombre: null })],
      ['carácter nulo en un mozo', 'patch', () => `/mozos/${ids.mozo}`, () => ({ nombre: `a${NULO}` })],
      ['nombre de marca null', 'patch', () => `/marcas/${marca}`, () => ({ nombre: null })],
      ['slug null', 'patch', () => `/marcas/${marca}`, () => ({ slug: null })],
      ['nombre de restaurante null', 'patch', () => `/restaurantes/${rest}`, () => ({ nombre: null })],
      ['modo de sesión null', 'patch', () => `/restaurantes/${rest}`, () => ({ modoSesion: null })],
      ['sección de recomendados null', 'patch', () => `/restaurantes/${rest}`, () => ({ nombreSeccionRecomendados: null })],
      ['carácter nulo en la dirección', 'patch', () => `/restaurantes/${rest}`, () => ({ direccion: `a${NULO}` })],
      ['carácter nulo en una clasificación', 'post', () => '/clasificaciones', () => ({ nombre: `a${NULO}` })],
    ]

    it.each(casos)('%s', async (_caso, metodo, ruta, body) => {
      const res = await comoDueno(metodo, ruta(), body())

      expect({ status: res.status, mensaje: res.body.message }).toMatchObject({ status: 400 })
    })
  })

  describe('nombres en blanco o enormes (B-76)', () => {
    let ids: { categoria: string; item: string; mesa: string; mozo: string }
    beforeAll(async () => {
      ids = { categoria: (await categoria()).id, item: (await plato()).id, mesa: (await fx.mesa(rest)).id, mozo: await fx.mozo(rest) }
    })

    type Caso = [string, 'post' | 'patch', () => string, (nombre: string) => object]
    const casos: Caso[] = [
      ['categoría', 'post', () => '/categorias', (nombre) => ({ nombre, restauranteId: rest })],
      ['ingrediente', 'post', () => '/ingredientes', (nombre) => ({ nombre, restauranteId: rest })],
      ['plato', 'post', () => '/items', (nombre) => ({ nombre, restauranteId: rest, precioBase: 1 })],
      ['plato editado', 'patch', () => `/items/${ids.item}`, (nombre) => ({ nombre })],
      ['mesa', 'post', () => '/mesas', (numero) => ({ numero, restauranteId: rest })],
      ['mesa editada', 'patch', () => `/mesas/${ids.mesa}`, (numero) => ({ numero })],
      ['mozo', 'patch', () => `/mozos/${ids.mozo}`, (nombre) => ({ nombre })],
      ['marca', 'patch', () => `/marcas/${marca}`, (nombre) => ({ nombre })],
      ['restaurante', 'patch', () => `/restaurantes/${rest}`, (nombre) => ({ nombre })],
      ['sección de recomendados', 'patch', () => `/restaurantes/${rest}`, (nombreSeccionRecomendados) => ({ nombreSeccionRecomendados })],
      ['clasificación', 'post', () => '/clasificaciones', (nombre) => ({ nombre })],
    ]

    it.each(casos)('%s: en blanco o de miles de caracteres responde 400', async (_caso, metodo, ruta, body) => {
      expect((await comoDueno(metodo, ruta(), body('   '))).status).toBe(400)
      expect((await comoDueno(metodo, ruta(), body('9'.repeat(5000)))).status).toBe(400)
    })

    it('se guardan sin los espacios de los costados', async () => {
      const res = await comoDueno('post', '/categorias', { nombre: `  Postres ${unico()}  `, restauranteId: rest })

      expect(res.body.nombre).toBe(res.body.nombre.trim())
    })
  })

  describe('la descripción de un plato (B-79)', () => {
    it('se puede borrar mandándola vacía', async () => {
      const item = await prisma.itemMenu.create({ data: { restauranteId: rest, nombre: `Plato ${unico()}`, precioBase: 1, descripcion: 'vieja' } })

      const res = await comoDueno('patch', `/items/${item.id}`, { descripcion: '' })

      expect(res.status).toBe(200)
      expect(res.body.descripcion).toBeNull()
    })
  })
})
