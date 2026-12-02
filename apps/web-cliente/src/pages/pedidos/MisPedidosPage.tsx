import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { EncabezadoPantalla, MarcoPantalla } from '../../components/PantallaComensal'
import { estadoCargando, estadoError, estadoVacio } from '../../components/estadosPantalla'
import { DistintivoDelPedido } from '../../components/DistintivoDelPedido'
import { usePedidosCliente } from '../../hooks/usePedidosCliente'
import type { PedidoCliente } from '../../hooks/usePedidosCliente'
import { C as TEMA } from '../../theme'
import {
  cantidadVigente,
  hayLineasEditadas,
  TEXTO_DE_LA_LINEA_MODIFICADA,
  TEXTO_DEL_ESTADO,
  tipoDeLaLinea,
} from '../../utils/estadoDelPedido'

const C = {
  orange:     TEMA.orange,
  navy:       TEMA.navy,
  orangeSoft: TEMA.orangeSoft,
  bg:         TEMA.bg,
  text:       TEMA.text,
  gray:       TEMA.gray,
  border:     TEMA.border,
}

const PROGRESS: Record<PedidoCliente['estado'], number | null> = {
  pendiente:      25,
  en_preparacion: 60,
  listo:          100,
  entregado:      null,
  anulado:        null,
}

const PROGRESS_COLOR: Record<PedidoCliente['estado'], string> = {
  pendiente:      C.orange,
  en_preparacion: C.orange,
  listo:          C.orange,
  entregado:      'transparent',
  anulado:        'transparent',
}

// Lo tachado va en gris: la cantidad que ya no vale, o el plato cancelado entero.
const TACHADO = { textDecoration: 'line-through', color: C.gray } as const

const FILA_DEL_PLATO = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 } as const

type LineaDelPedido = PedidoCliente['items'][number]

/**
 * Una línea de un pedido que el mozo editó (lo que se cobra es la cantidad que dejó). Un plato modificado muestra la cantidad vieja
 * tachada y en gris, la nueva en negrita y el distintivo "Modificado"; uno cancelado, toda la línea tachada y en gris con el
 * distintivo "Cancelado", el mismo de los estados del pedido. Lo que no cambió se ve como siempre. El significado está en el texto
 * (el distintivo y lo que lee el lector), no solo en el tachado ni en el color.
 */
function LineaDelPedido({ linea }: { linea: LineaDelPedido }) {
  const nombre = linea.item.nombre
  const tipo = tipoDeLaLinea(linea)

  if (tipo === 'cancelada') {
    return (
      <li style={FILA_DEL_PLATO}>
        <s style={TACHADO}>{linea.cantidad}× {nombre}</s>
        <DistintivoDelPedido>{TEXTO_DEL_ESTADO.anulado}</DistintivoDelPedido>
      </li>
    )
  }

  if (tipo === 'modificada') {
    return (
      <li style={FILA_DEL_PLATO}>
        <span>
          {/* El lector no dice la cantidad tachada suelta ("3 por 1 por…"): dice qué cambió. */}
          <s aria-hidden="true" style={TACHADO}>{linea.cantidad}×</s>{' '}
          <span className="sr-only">antes {linea.cantidad}, ahora </span>
          <strong style={{ color: C.text }}>{cantidadVigente(linea)}×</strong> {nombre}
        </span>
        <DistintivoDelPedido tono="aviso">{TEXTO_DE_LA_LINEA_MODIFICADA}</DistintivoDelPedido>
      </li>
    )
  }

  return (
    <li style={FILA_DEL_PLATO}>
      <span>{linea.cantidad}× {nombre}</span>
    </li>
  )
}

function PedidoCard({ pedido }: { pedido: PedidoCliente }) {
  const progress = PROGRESS[pedido.estado]
  const progColor = PROGRESS_COLOR[pedido.estado]

  const hora = new Date(pedido.createdAt).toLocaleTimeString('es-AR', {
    hour:   '2-digit',
    minute: '2-digit',
  })

  // Un pedido que el mozo no tocó se resume en una línea, como siempre; uno editado muestra cada plato en la suya.
  const editado = hayLineasEditadas(pedido.items)
  const resumen = pedido.items.map((i) => `${i.cantidad}× ${i.item.nombre}`).join(' · ')

  return (
    <div style={{
      background:   'white',
      border:       `1px solid ${C.border}`,
      borderRadius: 12,
      padding:      16,
    }}>
      {/* Fila superior: id + badge */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
        <span style={{
          fontFamily: 'Montserrat, sans-serif',
          fontWeight: 700,
          fontSize:   13,
          color:      C.text,
        }}>
          {/* El lector dice "Pedido ABC123" y no "numeral…": el "#" es solo para la vista. */}
          <span className="sr-only">Pedido </span>
          <span aria-hidden="true">#</span>
          {pedido.id.slice(0, 6).toUpperCase()}
        </span>
        <DistintivoDelPedido>{TEXTO_DEL_ESTADO[pedido.estado]}</DistintivoDelPedido>
      </div>

      {/* Hora de envío */}
      <p style={{
        fontFamily: 'Inter, sans-serif',
        fontSize:   12,
        color:      C.gray,
        margin:     '0 0 6px',
      }}>
        Enviado a las {hora}
      </p>

      {/* Ítems: resumidos en una línea, o uno por línea si el mozo editó el pedido */}
      {editado ? (
        <ul style={{
          fontFamily:    'Inter, sans-serif',
          fontSize:      12,
          color:         C.gray,
          listStyle:     'none',
          margin:        '0 0 10px',
          padding:       0,
          display:       'flex',
          flexDirection: 'column',
          gap:           4,
        }}>
          {pedido.items.map((linea) => <LineaDelPedido key={linea.id} linea={linea} />)}
        </ul>
      ) : (
        <p style={{
          fontFamily:   'Inter, sans-serif',
          fontSize:     12,
          color:        C.gray,
          margin:       '0 0 10px',
          // Todo el pedido a la vista: en el celular un pedido con varios platos se cortaba con "…" (B-133)
          overflowWrap: 'anywhere',
        }}>
          {resumen}
        </p>
      )}

      {/* Barra de progreso: decorativa, el estado ya lo dice el distintivo de arriba. */}
      {progress !== null && (
        <div aria-hidden="true" style={{
          height:       4,
          background:   '#F3F4F6',
          borderRadius: 999,
          overflow:     'hidden',
        }}>
          <div style={{
            height:       '100%',
            width:        `${progress}%`,
            background:   progColor,
            borderRadius: 999,
            transition:   'width 0.4s ease',
          }} />
        </div>
      )}
    </div>
  )
}

export function MisPedidosPage() {
  const navigate                  = useNavigate()
  const { pedidos, loading, error } = usePedidosCliente()

  // más reciente primero
  const ordenados = [...pedidos].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  )

  const marco = (contenido: ReactNode) => (
    <MarcoPantalla
      ancho={480}
      encabezado={<EncabezadoPantalla titulo="Mis pedidos" onVolver={() => navigate('/menu')} etiquetaVolver="Volver al menú" />}
    >
      {contenido}
    </MarcoPantalla>
  )

  if (loading) return marco(estadoCargando())

  if (error) return marco(estadoError(error, () => window.location.reload()))

  if (ordenados.length === 0) {
    return marco(estadoVacio({
      emoji:         '📋',
      texto:         'Todavía no hiciste ningún pedido',
      accion:        { texto: 'Ver el menú', onClick: () => navigate('/menu') },
      separarAccion: true,
    }))
  }

  /* ── lista ── */
  return marco(
    <div style={{
      flex:      1,
      overflowY: 'auto',
      padding:   '12px 16px 24px',
      display:   'flex',
      flexDirection: 'column',
      gap:       10,
    }}>
      {ordenados.map((pedido) => (
        <PedidoCard key={pedido.id} pedido={pedido} />
      ))}
    </div>,
  )
}
