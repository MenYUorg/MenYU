import { useEffect, useState } from 'react'

/** Hasta este ancho, en píxeles, es la pantalla de un celular (las de tablet y compu empiezan más arriba). */
export const ANCHO_DEL_CELULAR = 640

/**
 * ¿La pantalla es la de un celular? Sigue al navegador: se actualiza si se gira el teléfono o se cambia el tamaño de la ventana.
 * Las pantallas del personal que muestran columnas o encabezados anchos la usan para acomodarse (B-117).
 */
export function useEsPantallaChica(): boolean {
  const consulta = `(max-width: ${ANCHO_DEL_CELULAR}px)`
  const [chica, setChica] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(consulta).matches === true)

  useEffect(() => {
    const medio = window.matchMedia?.(consulta)
    if (!medio) return
    const actualizar = () => setChica(medio.matches)
    actualizar()
    medio.addEventListener('change', actualizar)
    return () => medio.removeEventListener('change', actualizar)
  }, [consulta])

  return chica
}
