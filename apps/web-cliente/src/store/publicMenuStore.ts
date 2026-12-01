import { create } from 'zustand'
import { api } from '../services/api'
import { useCarritoStore } from './carritoStore'
import type { MenuPublico, MenuPublicoItem } from '@menyu/types'

interface PublicMenuStore {
  /** El menú del último restaurante pedido (`menu.restaurante.id`): nunca se mezclan los de dos restaurantes. */
  menu: MenuPublico | null
  loading: boolean
  error: string | null
  /** Código HTTP del último error (`null` si no hubo respuesta del servidor, o si no hubo error). */
  errorStatus: number | null
  /** El restaurante cuyo menú se está pidiendo ahora (`null` si no hay un pedido en curso). */
  cargandoDe: string | null
  fetchMenu: (restauranteId: string) => Promise<void>
  /**
   * Reemplaza la carta que se está mirando por la nueva, sin pantalla de carga; si no llega, queda la que estaba (B-35).
   * `true` si quedó la nueva.
   */
  actualizarMenu: (restauranteId: string) => Promise<boolean>
  getItemById: (id: string) => MenuPublicoItem | undefined
  clear: () => void
}

/** ¿Este menú es el del restaurante con ese id? (los ids son UUID: no importan las mayúsculas). */
export function menuEsDe(menu: MenuPublico | null, restauranteId: string | null | undefined): boolean {
  return !!menu && !!restauranteId && menu.restaurante.id.toLowerCase() === restauranteId.toLowerCase()
}

// Cada pedido lleva un número: la respuesta de un pedido que ya no es el último (se pasó a otro restaurante) se descarta.
let pedidoMenu = 0
// Lo mismo para las actualizaciones en segundo plano: un aviso posterior, o un pedido nuevo, dejan vieja a la anterior.
let actualizacion = 0
// El número de la última actualización que quedó puesta: un pedido anterior a ella que llegue después trae una carta vieja.
let aplicada = 0

export const usePublicMenuStore = create<PublicMenuStore>()((set, get) => ({
  menu: null,
  loading: false,
  error: null,
  errorStatus: null,
  cargandoDe: null,

  fetchMenu: async (restauranteId) => {
    const { loading, cargandoDe, menu: actual } = get()
    // Ya se está pidiendo este mismo menú. Si se pide el de otro restaurante, se descarta el pedido anterior.
    if (loading && cargandoDe === restauranteId) return

    const pedido = ++pedidoMenu
    const alPedir = ++actualizacion
    set({
      loading: true,
      error: null,
      errorStatus: null,
      cargandoDe: restauranteId,
      // El menú de otro restaurante no se muestra mientras llega el pedido.
      menu: menuEsDe(actual, restauranteId) ? actual : null,
    })
    try {
      const menu = await api.menu.publico(restauranteId)
      if (pedido !== pedidoMenu || aplicada > alPedir) return
      set({ menu })
      // El carrito se guarda en el navegador: con el menú nuevo se corrigen los precios que cambiaron.
      useCarritoStore.getState().repreciar(menu)
    } catch (e) {
      if (pedido !== pedidoMenu || aplicada > alPedir) return
      const status = (e as { status?: unknown } | null)?.status
      set({
        error: e instanceof Error ? e.message : 'Error al cargar el menú',
        errorStatus: typeof status === 'number' ? status : null,
      })
    } finally {
      if (pedido === pedidoMenu) set({ loading: false, cargandoDe: null })
    }
  },

  actualizarMenu: async (restauranteId) => {
    const { menu: actual, loading, cargandoDe } = get()
    if (!menuEsDe(actual, restauranteId)) {
      // Se está mirando (o llegando) la carta de otro restaurante: no se toca. La de este se pide al volver a ella.
      if (actual || (loading && cargandoDe !== restauranteId)) return false
      // Sin ninguna carta no hay nada que conservar: se pide como siempre.
      await get().fetchMenu(restauranteId)
      const { menu, error } = get()
      return menuEsDe(menu, restauranteId) && !error
    }

    const vuelta = ++actualizacion
    try {
      const menu = await api.menu.publico(restauranteId)
      if (vuelta !== actualizacion) return false
      aplicada = vuelta
      set({ menu, error: null, errorStatus: null })
      useCarritoStore.getState().repreciar(menu)
      return true
    } catch (e) {
      // Solo un 404 saca la carta: el restaurante se dio de baja. Con cualquier otro error la que está sigue sirviendo.
      if (vuelta === actualizacion && (e as { status?: unknown } | null)?.status === 404) {
        set({ menu: null, error: e instanceof Error ? e.message : 'Error al cargar el menú', errorStatus: 404 })
      }
      return false
    }
  },

  getItemById: (id) => {
    const menu = get().menu
    if (!menu) return undefined
    for (const cat of menu.categorias) {
      const found = cat.itemsDirectos.find((item) => item.id === id)
      if (found) return found
    }
    // Un plato sin categoría solo aparece en recomendados o en descuentos.
    return (
      (menu.recomendados ?? []).find((item) => item.id === id) ??
      (menu.descuentos ?? []).find((item) => item.id === id)
    )
  },

  clear: () => set({ menu: null, error: null, errorStatus: null }),
}))
