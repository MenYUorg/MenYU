import type { PerfilUsuario } from '@menyu/types'
import { isAuthRetryableFetchError } from '@supabase/supabase-js'
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { clienteAuth } from './cliente'
import { recargar } from './ir'
import { irAlLogin, irASinAcceso, irASuApp, logout } from './navegacion'
import { obtenerPerfil } from './perfil'
import { alVolverALaPestana, INTERVALO_DE_REVALIDACION_MS, useRevalidarSesion } from './revalidacion'

const PerfilContext = createContext<PerfilUsuario | null>(null)

/** El perfil de `GET /auth/me` del usuario con sesión. Solo dentro de `RequireAuth`. */
export function usePerfil(): PerfilUsuario {
  const perfil = useContext(PerfilContext)
  if (!perfil) throw new Error('usePerfil() se usa dentro de <RequireAuth>')
  return perfil
}

type Estado =
  | { tipo: 'verificando' }
  | { tipo: 'error' }
  | { tipo: 'listo'; perfil: PerfilUsuario; supabaseUserId: string }

export interface RequireAuthProps {
  /** Si el perfil puede usar esta app. Lo normal: `(perfil) => tieneAcceso(perfil, 'admin')`. */
  puedeEntrar: (perfil: PerfilUsuario) => boolean
  children: ReactNode
  /** Mientras se verifica la sesión, o mientras el navegador se va a web-auth. */
  cargando?: ReactNode
  /** El backend no respondió: la sesión puede ser válida, así que se ofrece reintentar en vez de mandar al login. */
  error?: (reintentar: () => void) => ReactNode
}

function ErrorPorDefecto({ reintentar }: { reintentar: () => void }) {
  return (
    <div role="alert">
      <p>No pudimos revisar a qué tenés acceso. Probá de nuevo en unos minutos.</p>
      <button type="button" onClick={reintentar}>
        Reintentar
      </button>{' '}
      {/* La salida cuando el backend no responde, o para entrar con otra cuenta (B-59) */}
      <button type="button" onClick={() => void logout()}>
        Cerrar sesión
      </button>
    </div>
  )
}

/** Lo que decide qué puede ver una persona: si es ROOT y en qué marcas y restaurantes tiene qué rol. Los nombres no cuentan. */
function accesoDe({ esRoot, membresias }: PerfilUsuario): string {
  const lugares = membresias.map(({ rol, marca, restaurante }) => {
    const sucursales = (marca?.restaurantes ?? []).map((r) => r.id).sort((a, b) => a.localeCompare(b))
    return [rol, restaurante?.id ?? marca?.id, ...sucursales].join(':')
  })
  return JSON.stringify([esRoot, lugares.sort((a, b) => a.localeCompare(b))])
}

/**
 * El acceso se puede quitar o cambiar con la app abierta (B-50): al volver a la pestaña y cada tanto se pide de nuevo el
 * perfil. Si ya no tiene ninguno, "sin acceso"; si cambió, la app se recarga y arranca con lo que le toca ahora.
 */
function useRevalidarAcceso(cargado: { perfil: PerfilUsuario; supabaseUserId: string } | null): void {
  const acceso = cargado ? accesoDe(cargado.perfil) : null
  const usuario = cargado?.supabaseUserId
  useEffect(() => {
    if (acceso === null) return
    let vigente = true
    // Al volver a la pestaña el navegador avisa dos veces (foco y visibilidad): un pedido a la vez
    let revisando = false
    const revisar = async () => {
      if (revisando) return
      revisando = true
      try {
        const { data } = await clienteAuth().auth.getSession()
        // Sin sesión, o con la de otra cuenta, ya actúa useRevalidarSesion
        if (data.session?.user.id !== usuario) return
        const resultado = await obtenerPerfil(data.session!.access_token)
        if (!vigente) return
        if (resultado.tipo === 'sin-acceso') {
          vigente = false
          irASinAcceso()
        } else if (resultado.tipo === 'ok' && accesoDe(resultado.perfil) !== acceso) {
          vigente = false
          recargar()
        }
      } catch {
        // Sin red: se vuelve a revisar la próxima vez.
      } finally {
        revisando = false
      }
    }
    const dejarDeEscuchar = alVolverALaPestana(() => void revisar())
    const intervalo = window.setInterval(() => void revisar(), INTERVALO_DE_REVALIDACION_MS)
    return () => {
      vigente = false
      dejarDeEscuchar()
      window.clearInterval(intervalo)
    }
  }, [acceso, usuario])
}

/**
 * Exige sesión de Supabase y acceso a esta app (docs/auth/specs/auth.md, Fase 4):
 * - Sin sesión → web-auth, con el `redirect` de vuelta a esta pantalla.
 * - Token rechazado por el backend (401) → se cierra la sesión local y web-auth.
 * - Sesión sin `Usuario` en MenYU (403) → "Tu cuenta no tiene acceso" de web-auth.
 * - Con acceso a MenYU pero no a esta app → web-auth sin `redirect`, que lo manda a la suya.
 *
 * El rol nunca se decide acá: el backend lo vuelve a resolver en cada pedido. Esto solo elige qué pantalla mostrar.
 */
export function RequireAuth({ puedeEntrar, children, cargando = null, error }: RequireAuthProps) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'verificando' })
  const puedeEntrarRef = useRef(puedeEntrar)
  useEffect(() => {
    puedeEntrarRef.current = puedeEntrar
  })
  const montado = useRef(true)
  useEffect(() => {
    montado.current = true
    return () => {
      montado.current = false
    }
  }, [])

  const verificar = useCallback(async () => {
    setEstado({ tipo: 'verificando' })
    try {
      const { data, error: alLeer } = await clienteAuth().auth.getSession()
      if (!data.session) {
        // Con el token vencido y sin red la sesión sigue guardada: se ofrece reintentar en vez de ir al login (B-44)
        if (!alLeer || !isAuthRetryableFetchError(alLeer)) return irAlLogin()
        if (montado.current) setEstado({ tipo: 'error' })
        return
      }

      const resultado = await obtenerPerfil(data.session.access_token)
      if (resultado.tipo === 'sesion-invalida') {
        await clienteAuth().auth.signOut({ scope: 'local' })
        return irAlLogin()
      }
      if (resultado.tipo === 'sin-acceso') return irASinAcceso()
      if (resultado.tipo === 'error') {
        if (montado.current) setEstado({ tipo: 'error' })
        return
      }
      if (!puedeEntrarRef.current(resultado.perfil)) return irASuApp()
      if (montado.current) {
        setEstado({ tipo: 'listo', perfil: resultado.perfil, supabaseUserId: data.session.user.id })
      }
    } catch {
      if (montado.current) setEstado({ tipo: 'error' })
    }
  }, [])

  useEffect(() => {
    void verificar()
  }, [verificar])

  useRevalidarSesion(estado.tipo === 'listo' ? estado.supabaseUserId : null, {
    alPerderla: () => irAlLogin(),
    alCambiarDeUsuario: recargar,
  })
  useRevalidarAcceso(estado.tipo === 'listo' ? estado : null)

  if (estado.tipo === 'listo') {
    return <PerfilContext.Provider value={estado.perfil}>{children}</PerfilContext.Provider>
  }
  if (estado.tipo === 'error') {
    const reintentar = () => void verificar()
    return <>{error ? error(reintentar) : <ErrorPorDefecto reintentar={reintentar} />}</>
  }
  return <>{cargando}</>
}
