import { useConexionStore } from '../utils/conexion'

/**
 * El aviso chico de "sin conexión" de cocina y del salón: aparece cuando se corta el tiempo real y se va solo al volver. Sin él, la
 * cocina no sabe que está mirando datos viejos (B-26 de docs/calidad/revision-bugs). No tapa los botones: va arriba, al centro, y
 * no recibe toques.
 */
export function AvisoSinConexion() {
  const sinConexion = useConexionStore((s) => s.caidos.size > 0)
  if (!sinConexion) return null
  return (
    <div
      role="status"
      style={{
        position: 'fixed',
        top: 8,
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 10000,
        pointerEvents: 'none',
        maxWidth: 'calc(100vw - 24px)',
        background: '#FEF3C7',
        color: '#78350F',
        border: '1px solid #F59E0B',
        borderRadius: 999,
        padding: '6px 14px',
        fontFamily: 'Inter, sans-serif',
        fontSize: 12,
        fontWeight: 600,
        textAlign: 'center',
        boxShadow: '0 2px 8px rgba(0,0,0,0.12)',
      }}
    >
      Sin conexión: puede haber novedades que todavía no se ven. Reconectando…
    </div>
  )
}
