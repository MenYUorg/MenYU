import { redirectValido } from './redirect'

// Adónde volver después de recuperar la contraseña (B-55). El link del mail sale de la plantilla de Supabase y no trae el
// `redirect`, así que se recuerda en este navegador, para ese email y por una hora.
const CLAVE = 'menyu_auth_vuelta'
const VIGENCIA_MS = 60 * 60 * 1000

interface Vuelta {
  email: string
  redirect: string
  hasta: number
}

/** Al pedir el mail. Sin `redirect`, olvida el anterior. */
export function recordarVuelta(email: string, redirect: string | null): void {
  try {
    if (!redirect) return localStorage.removeItem(CLAVE)
    const vuelta: Vuelta = { email: email.toLowerCase(), redirect, hasta: Date.now() + VIGENCIA_MS }
    localStorage.setItem(CLAVE, JSON.stringify(vuelta))
  } catch {
    // Sin localStorage (ventana privada, datos bloqueados) se sigue sin recordar.
  }
}

/** Lo recordado para ese email, una sola vez y validado de nuevo: lo guardado en el navegador se puede cambiar. */
export function tomarVuelta(email: string | undefined): string | null {
  try {
    const guardado = JSON.parse(localStorage.getItem(CLAVE) ?? 'null') as Vuelta | null
    if (!guardado || guardado.email !== email?.toLowerCase() || Date.now() > guardado.hasta) return null
    localStorage.removeItem(CLAVE)
    return redirectValido(guardado.redirect)
  } catch {
    return null
  }
}
