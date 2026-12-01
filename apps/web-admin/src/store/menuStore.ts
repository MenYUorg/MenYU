import { create } from 'zustand'
import { api } from '../services/api'
import type { ItemMenu, CategoriaMenu, Comanda, Ingrediente, ClasificacionDieta, UpdateItemDescuentoRequest } from '@menyu/types'
import type { CreateItemInput, UpdateItemInput } from '../services/api'

interface MenuStore {
  items: ItemMenu[]
  categorias: CategoriaMenu[]
  /** Las comandas del restaurante elegido; null = todavía no cargaron o no se pudieron cargar. */
  comandas: Comanda[] | null
  /** Distingue "todavía está cargando" de "falló": con `comandas` en null los dos se ven igual. */
  comandasEstado: 'cargando' | 'ok' | 'error'
  ingredientes: Ingrediente[]
  clasificaciones: ClasificacionDieta[]
  loading: boolean
  error: string | null

  fetchItems: (restauranteId: string) => Promise<void>
  fetchCategorias: (restauranteId: string) => Promise<void>
  fetchComandas: (restauranteId: string) => Promise<void>
  fetchIngredientes: (restauranteId: string) => Promise<void>
  fetchClasificaciones: (restauranteId: string) => Promise<void>

  createItem: (data: CreateItemInput) => Promise<ItemMenu>
  updateItem: (id: string, data: UpdateItemInput) => Promise<void>
  deleteItem: (id: string) => Promise<void>
  setDescuento: (id: string, data: UpdateItemDescuentoRequest) => Promise<ItemMenu>
  quitarDescuento: (id: string) => Promise<ItemMenu>
  uploadItemImage: (id: string, file: File) => Promise<void>
  deleteItemImage: (id: string) => Promise<void>

  createCategoria: (data: { nombre: string; restauranteId: string }) => Promise<void>
  updateCategoria: (id: string, data: { nombre?: string; orden?: number }) => Promise<void>
  deleteCategoria: (id: string) => Promise<void>

  createIngrediente: (data: { nombre: string; restauranteId: string; esAlergeno?: boolean }) => Promise<Ingrediente>
  updateIngrediente: (id: string, data: { nombre?: string; esAlergeno?: boolean }) => Promise<void>
  deleteIngrediente: (id: string) => Promise<void>

  createClasificacion: (nombre: string) => Promise<void>
  updateClasificacion: (id: string, nombre: string) => Promise<void>
  deleteClasificacion: (id: string) => Promise<void>

  /** Vuelve a pedir un plato y lo reemplaza en la lista: para lo que se cambia sin pasar por la tienda (B-66). */
  refrescarItem: (id: string) => Promise<void>
  /** Un aviso para la pantalla del menú. */
  avisarError: (mensaje: string) => void
  clearError: () => void
}

/** Número del último `fetchComandas`: solo el pedido más nuevo puede escribir su resultado. */
let ultimoPedidoDeComandas = 0

type Lista = 'items' | 'categorias' | 'ingredientes' | 'clasificaciones'
/** El último pedido de cada lista y de qué restaurante es: la respuesta de uno anterior no pisa la del nuevo (B-71). */
const ultimoPedido: Record<Lista, number> = { items: 0, categorias: 0, ingredientes: 0, clasificaciones: 0 }
const restauranteDe: Partial<Record<Lista, string>> = {}
/** Cuántas listas se están cargando: "Cargando…" sigue hasta que llega la última. */
let cargasEnCurso = 0

export const useMenuStore = create<MenuStore>()((set) => {
  async function cargar<L extends Lista>(
    lista: L,
    restauranteId: string,
    pedir: () => Promise<MenuStore[L]>,
    mensajeSiFalla: string,
  ) {
    const pedido = ++ultimoPedido[lista]
    // Las de otro restaurante no se muestran mientras llegan las nuevas (ni si no llegan)
    if (restauranteDe[lista] !== undefined && restauranteDe[lista] !== restauranteId) {
      set({ [lista]: [] } as Partial<MenuStore>)
    }
    restauranteDe[lista] = restauranteId
    cargasEnCurso += 1
    set({ loading: true, error: null })
    try {
      const datos = await pedir()
      if (pedido === ultimoPedido[lista]) set({ [lista]: datos } as Partial<MenuStore>)
    } catch (e) {
      if (pedido === ultimoPedido[lista]) set({ error: e instanceof Error ? e.message : mensajeSiFalla })
    } finally {
      cargasEnCurso -= 1
      if (cargasEnCurso === 0) set({ loading: false })
    }
  }

  return {
  items: [],
  categorias: [],
  comandas: null,
  comandasEstado: 'cargando',
  ingredientes: [],
  clasificaciones: [],
  loading: false,
  error: null,

  fetchItems: (restauranteId) =>
    cargar('items', restauranteId, () => api.items.list(restauranteId), 'Error al cargar ítems'),

  fetchCategorias: (restauranteId) =>
    cargar('categorias', restauranteId, () => api.categorias.list(restauranteId), 'Error al cargar categorías'),

  // Es un dato accesorio del formulario del plato: si falla no rompe la pantalla ni toca `error`; deja null.
  // Arranca en null para que la lista del restaurante anterior no quede mientras llega la nueva.
  fetchComandas: async (restauranteId) => {
    const pedido = ++ultimoPedidoDeComandas
    set({ comandas: null, comandasEstado: 'cargando' })
    try {
      const lista = await api.comandas.listar(restauranteId)
      // La respuesta (de éxito o de error) de un pedido anterior no pisa la de uno más nuevo.
      if (pedido === ultimoPedidoDeComandas) set({ comandas: lista, comandasEstado: 'ok' })
    } catch {
      if (pedido === ultimoPedidoDeComandas) set({ comandas: null, comandasEstado: 'error' })
    }
  },

  fetchIngredientes: (restauranteId) =>
    cargar('ingredientes', restauranteId, () => api.ingredientes.list(restauranteId), 'Error al cargar ingredientes'),

  fetchClasificaciones: (restauranteId) =>
    cargar('clasificaciones', restauranteId, () => api.clasificaciones.list(restauranteId), 'Error al cargar clasificaciones'),

  // Los cambios no usan `loading`: con él, cada interruptor reemplazaba la carta por "Cargando…" y volvía arriba (B-73)

  createItem: async (data) => {
    set({ error: null })
    try {
      const item = await api.items.create(data)
      set((s) => ({ items: [...s.items, item] }))
      return item
    }
    catch (e) { set({ error: e instanceof Error ? e.message : 'Error al crear ítem' }); throw e }
  },

  updateItem: async (id, data) => {
    set({ error: null })
    try { const u = await api.items.update(id, data); set((s) => ({ items: s.items.map((i) => (i.id === id ? u : i)) })) }
    catch (e) { set({ error: e instanceof Error ? e.message : 'Error al actualizar ítem' }); throw e }
  },

  deleteItem: async (id) => {
    set({ error: null })
    try { await api.items.delete(id); set((s) => ({ items: s.items.filter((i) => i.id !== id) })) }
    catch (e) { set({ error: e instanceof Error ? e.message : 'Error al eliminar ítem' }); throw e }
  },

  // El descuento no usa `loading` ni `error` del store: la lista no tiene que parpadear con "Cargando…" y el
  // motivo de un rechazo lo muestra el modal del descuento, que recibe el error.
  setDescuento: async (id, data) => {
    const u = await api.items.setDescuento(id, data)
    set((s) => ({ items: s.items.map((i) => (i.id === id ? u : i)) }))
    return u
  },

  quitarDescuento: async (id) => {
    const u = await api.items.quitarDescuento(id)
    set((s) => ({ items: s.items.map((i) => (i.id === id ? u : i)) }))
    return u
  },

  uploadItemImage: async (id, file) => {
    set({ error: null })
    try { const u = await api.items.uploadImage(id, file); set((s) => ({ items: s.items.map((i) => (i.id === id ? u : i)) })) }
    catch (e) { set({ error: e instanceof Error ? e.message : 'Error al subir imagen' }); throw e }
  },

  deleteItemImage: async (id) => {
    set({ error: null })
    try { const u = await api.items.deleteImage(id); set((s) => ({ items: s.items.map((i) => (i.id === id ? u : i)) })) }
    catch (e) { set({ error: e instanceof Error ? e.message : 'Error al quitar imagen' }); throw e }
  },

  createCategoria: async (data) => {
    set({ error: null })
    try { const cat = await api.categorias.create(data); set((s) => ({ categorias: [...s.categorias, cat] })) }
    catch (e) { set({ error: e instanceof Error ? e.message : 'Error al crear categoría' }); throw e }
  },

  updateCategoria: async (id, data) => {
    set({ error: null })
    try { const u = await api.categorias.update(id, data); set((s) => ({ categorias: s.categorias.map((c) => (c.id === id ? u : c)) })) }
    catch (e) { set({ error: e instanceof Error ? e.message : 'Error al actualizar categoría' }); throw e }
  },

  deleteCategoria: async (id) => {
    set({ error: null })
    try { await api.categorias.delete(id); set((s) => ({ categorias: s.categorias.filter((c) => c.id !== id) })) }
    catch (e) { set({ error: e instanceof Error ? e.message : 'Error al eliminar categoría' }); throw e }
  },

  createIngrediente: async (data) => {
    set({ error: null })
    try {
      const ing = await api.ingredientes.create(data)
      set((s) => ({ ingredientes: [...s.ingredientes, ing] }))
      return ing
    }
    catch (e) { set({ error: e instanceof Error ? e.message : 'Error al crear ingrediente' }); throw e }
  },

  updateIngrediente: async (id, data) => {
    set({ error: null })
    try { const u = await api.ingredientes.update(id, data); set((s) => ({ ingredientes: s.ingredientes.map((i) => (i.id === id ? u : i)) })) }
    catch (e) { set({ error: e instanceof Error ? e.message : 'Error al actualizar ingrediente' }); throw e }
  },

  deleteIngrediente: async (id) => {
    set({ error: null })
    try { await api.ingredientes.delete(id); set((s) => ({ ingredientes: s.ingredientes.filter((i) => i.id !== id) })) }
    catch (e) { set({ error: e instanceof Error ? e.message : 'Error al eliminar ingrediente' }); throw e }
  },

  createClasificacion: async (nombre) => {
    set({ error: null })
    try {
      const c = await api.clasificaciones.create({ nombre })
      set((s) => ({ clasificaciones: [...s.clasificaciones, c].sort((a, b) => a.nombre.localeCompare(b.nombre)) }))
    } catch (e) { set({ error: e instanceof Error ? e.message : 'Error al crear clasificación' }); throw e }
  },

  updateClasificacion: async (id, nombre) => {
    set({ error: null })
    try {
      const u = await api.clasificaciones.update(id, { nombre })
      set((s) => ({ clasificaciones: s.clasificaciones.map((c) => (c.id === id ? u : c)).sort((a, b) => a.nombre.localeCompare(b.nombre)) }))
    } catch (e) { set({ error: e instanceof Error ? e.message : 'Error al actualizar clasificación' }); throw e }
  },

  deleteClasificacion: async (id) => {
    set({ error: null })
    try { await api.clasificaciones.delete(id); set((s) => ({ clasificaciones: s.clasificaciones.filter((c) => c.id !== id) })) }
    catch (e) { set({ error: e instanceof Error ? e.message : 'Error al eliminar clasificación' }); throw e }
  },

  refrescarItem: async (id) => {
    try {
      const u = await api.items.get(id)
      set((s) => ({ items: s.items.map((i) => (i.id === id ? u : i)) }))
    } catch {
      // Queda lo que se veía; la lista se vuelve a pedir al entrar a la pantalla
    }
  },

  avisarError: (mensaje) => set({ error: mensaje }),
  clearError: () => set({ error: null }),
  }
})
