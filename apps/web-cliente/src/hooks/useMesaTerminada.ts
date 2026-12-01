import { createContext, useContext } from 'react'

/**
 * `true` mientras la tarjeta de gracias está encima de todo porque el local cerró o cobró la mesa (`SessionGuard`, en
 * `App.tsx`). Es un diálogo de alerta: lo que se dibuja en el <body>, fuera de lo que la app deja inerte (el chat del
 * asistente), tiene que cerrarse, o quedarían dos diálogos modales a la vez.
 */
export const MesaTerminadaContext = createContext(false)

export const useMesaTerminada = () => useContext(MesaTerminadaContext)
