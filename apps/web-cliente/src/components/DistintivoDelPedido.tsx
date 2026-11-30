import type { ReactNode } from 'react'
import { C as TEMA } from '../theme'

/**
 * El distintivo de "Mis pedidos": el de los cinco estados del pedido y, con otro tono, el "Modificado" de un plato que el mozo
 * cambió. Es un solo componente para que se vean igual. El estado se distingue por el texto, no por el color: los cinco estados
 * comparten el mismo tono (decisión 2 de `docs/a11y/plan-cliente.md`); `aviso` es el ámbar de "Modificado", con un contraste de
 * 8,2:1 (`theme.spec.ts` lo comprueba).
 */
export type TonoDelDistintivo = 'estado' | 'aviso'

const COLORES: Record<TonoDelDistintivo, { fondo: string; texto: string }> = {
  estado: { fondo: TEMA.orangeSoft, texto: TEMA.orangeText },
  aviso: { fondo: TEMA.amberSoft, texto: TEMA.amberText },
}

export function DistintivoDelPedido({ children, tono = 'estado' }: { children: ReactNode; tono?: TonoDelDistintivo }) {
  return (
    <span
      style={{
        background: COLORES[tono].fondo,
        color: COLORES[tono].texto,
        fontFamily: 'Inter, sans-serif',
        fontWeight: 600,
        fontSize: 11,
        padding: '3px 10px',
        borderRadius: 20,
      }}
    >
      {children}
    </span>
  )
}
