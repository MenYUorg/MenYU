import { create } from 'zustand'
import { api } from '../services/api'
import { useSessionStore } from './sessionStore'

interface ComensalStore {
  comensalId: string | null
  nombre: string | null
  error: string | null
  /** El código HTTP del último error (409: el nombre ya existe en la mesa); null si no hubo respuesta o no hubo error. */
  errorStatus: number | null
  hidratar: () => void
  crearComensal: (sesionId: string, nombre: string, esOwner: boolean) => Promise<void>
  /** Entra como un comensal que ya existe en la mesa, con el PIN de la mesa (B-114). */
  reclamarComensal: (sesionId: string, nombre: string, pin: string) => Promise<void>
  reset: () => void
}

const statusDe = (e: unknown): number | null => {
  const status = (e as { status?: unknown } | null)?.status
  return typeof status === 'number' ? status : null
}

const COMENSAL_ID_KEY = 'menyu_comensal_id'
const COMENSAL_NOMBRE_KEY = 'menyu_comensal_nombre'

export const useComensalStore = create<ComensalStore>()((set) => ({
  comensalId: sessionStorage.getItem(COMENSAL_ID_KEY),
  nombre: sessionStorage.getItem(COMENSAL_NOMBRE_KEY),
  error: null,
  errorStatus: null,

  hidratar: () => {
    set({
      comensalId: sessionStorage.getItem(COMENSAL_ID_KEY),
      nombre: sessionStorage.getItem(COMENSAL_NOMBRE_KEY),
    })
  },

  crearComensal: async (sesionId, nombre, esOwner) => {
    set({ error: null, errorStatus: null })
    const jwt = useSessionStore.getState().jwt
    if (!jwt) {
      set({ error: 'No hay sesión activa' })
      return
    }
    try {
      const comensal = await api.comensales.crear(jwt, sesionId, nombre, esOwner)
      sessionStorage.setItem(COMENSAL_ID_KEY, comensal.id)
      sessionStorage.setItem(COMENSAL_NOMBRE_KEY, comensal.nombre)
      set({ comensalId: comensal.id, nombre: comensal.nombre })
    } catch (e) {
      set({ error: e instanceof Error ? e.message : 'Error al registrar el comensal', errorStatus: statusDe(e) })
    }
  },

  reclamarComensal: async (sesionId, nombre, pin) => {
    set({ error: null, errorStatus: null })
    const jwt = useSessionStore.getState().jwt
    if (!jwt) {
      set({ error: 'No hay sesión activa' })
      return
    }
    try {
      const comensal = await api.comensales.reclamar(jwt, sesionId, nombre, pin)
      sessionStorage.setItem(COMENSAL_ID_KEY, comensal.id)
      sessionStorage.setItem(COMENSAL_NOMBRE_KEY, comensal.nombre)
      set({ comensalId: comensal.id, nombre: comensal.nombre })
    } catch (e) {
      set({ error: e instanceof Error ? e.message : 'No se pudo recuperar el nombre', errorStatus: statusDe(e) })
    }
  },

  reset: () => {
    sessionStorage.removeItem(COMENSAL_ID_KEY)
    sessionStorage.removeItem(COMENSAL_NOMBRE_KEY)
    set({ comensalId: null, nombre: null, error: null, errorStatus: null })
  },
}))
