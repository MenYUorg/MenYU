import { useState } from 'react'
import type { PreparacionDeTurno, TurnoDeCaja } from '@menyu/types'
import { api, ApiError } from '../services/api'
import { AsignacionDeMesas } from './AsignacionDeMesas'
import { MovimientosDelTurno } from './MovimientosDelTurno'
import { CierreDelTurno } from './CierreDelTurno'
import type { ResultadoDelCierre } from '../utils/cierre'
import { formatearFechaHora, formatearMonto, ordenarMesas } from '@menyu/ui/caja'
import { MENSAJE_TURNO_CERRADO } from '../utils/conflictosDeCaja'
import {
  estiloBotonContorno, estiloBotonPrimario, estiloBotonSecundario, estiloCelda, estiloErrorBanda, estiloTarjeta, estiloTexto,
  estiloTitulo,
} from './estilosDeCaja'
import {
  asignacionesAEnviar,
  asignacionesIniciales,
  asignacionesQueNoSiguen,
  textoDeAsignacionQueNoSigue,
  type ValoresDeAsignacion,
} from '../utils/asignaciones'

const C = {
  orange:   '#E8563A',
  orangeBg: '#FDF0ED',
  navy:     '#2D3561',
  white:    '#FFFFFF',
  border:   '#E6E8EF',
  textMut:  '#6B7280',
  green:    '#1F9D57',
  greenBg:  '#E8F6EE',
  red:      '#dc2626',
} as const

type Reasignacion =
  | { estado: 'cerrada' }
  | { estado: 'cargando' }
  | { estado: 'error'; mensaje: string }
  | { estado: 'editando'; preparacion: PreparacionDeTurno; valores: ValoresDeAsignacion; guardando: boolean; error: string | null }

interface TurnoAbiertoProps {
  turno: TurnoDeCaja
  restauranteId: string
  /** El turno que devolvió PUT /turnos/:id/asignaciones. */
  onReasignado: (turno: TurnoDeCaja) => void
  /** El turno se cerró mientras se editaba: la pantalla vuelve a leer el turno actual y muestra `mensaje`. */
  onTurnoCambio: (mensaje: string) => void
  /** El turno se cerró desde acá: la pantalla muestra el resultado. */
  onCerrado: (resultado: ResultadoDelCierre) => void
  /** Cuántas veces se actualizó la pantalla con el turno a la vista: los movimientos vuelven a leer su lista (B-146). */
  lecturas?: number
}

const mensajeDe = (e: unknown, porDefecto: string) => (e instanceof Error && e.message ? e.message : porDefecto)

/**
 * El turno abierto del restaurante (#359): desde cuándo y quién lo abrió, sus cajas con el fondo, las observaciones y
 * las mesas por mozo, los movimientos de caja y el cierre. "Reasignar mesas" pide la preparación cada vez (los mozos y
 * las mesas pueden haber cambiado) y arranca desde las asignaciones actuales del turno, no desde la precarga.
 */
export function TurnoAbierto({ turno, restauranteId, onReasignado, onTurnoCambio, onCerrado, lecturas = 0 }: TurnoAbiertoProps) {
  const [reasignacion, setReasignacion] = useState<Reasignacion>({ estado: 'cerrada' })

  async function abrirEditor() {
    setReasignacion({ estado: 'cargando' })
    try {
      const preparacion = await api.turnos.preparacion(restauranteId)
      setReasignacion({
        estado: 'editando',
        preparacion,
        valores: asignacionesIniciales(preparacion.mesas, preparacion.mozos, turno.asignaciones),
        guardando: false,
        error: null,
      })
    } catch (e) {
      setReasignacion({ estado: 'error', mensaje: mensajeDe(e, 'No se pudieron cargar las mesas y los mozos') })
    }
  }

  async function guardar(edicion: Extract<Reasignacion, { estado: 'editando' }>) {
    setReasignacion({ ...edicion, guardando: true, error: null })
    try {
      const { turno: actualizado } = await api.turnos.reasignar(turno.id, asignacionesAEnviar(edicion.valores))
      setReasignacion({ estado: 'cerrada' })
      onReasignado(actualizado)
    } catch (e) {
      const mensaje = mensajeDe(e, 'No se pudieron guardar las mesas')
      if (e instanceof ApiError && e.status === 409 && mensaje === MENSAJE_TURNO_CERRADO) {
        onTurnoCambio(mensaje)
        return
      }
      setReasignacion({ ...edicion, guardando: false, error: mensaje })
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <section
        aria-label="Turno abierto"
        style={{ ...estiloTarjeta, display: 'flex', flexDirection: 'column', gap: 10 }}
      >
        <div style={{ alignSelf: 'flex-start', display: 'flex', alignItems: 'center', gap: 6, background: '#E4F6EC', padding: '6px 13px', borderRadius: 999 }}>
          <div style={{ width: 7, height: 7, borderRadius: '50%', background: '#1F9D57' }} />
          <span style={{ fontFamily: 'Montserrat,sans-serif', fontWeight: 700, fontSize: 12, color: '#1F9D57' }}>Turno abierto</span>
        </div>
        <p style={{ ...estiloTexto, color: C.textMut }}>
          Desde {formatearFechaHora(turno.abiertoEn)} · abrió {turno.abiertoPor.nombre}
        </p>

        <ul aria-label="Cajas del turno" style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {turno.cajas.map((caja) => (
            <li key={caja.id} style={{ ...estiloTexto, border: `1px solid ${C.border}`, borderRadius: 8, padding: '6px 12px' }}>
              <strong>{caja.nombre}</strong> · fondo {formatearMonto(caja.fondoInicial)}
            </li>
          ))}
        </ul>

        {turno.observaciones && (
          <p style={{ ...estiloTexto, color: C.textMut }}>Observaciones: {turno.observaciones}</p>
        )}
      </section>

      <section
        aria-labelledby="mesas-por-mozo"
        style={{ ...estiloTarjeta, display: 'flex', flexDirection: 'column', gap: 10 }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <h2 id="mesas-por-mozo" style={estiloTitulo}>Mesas por mozo</h2>
          {(reasignacion.estado === 'cerrada' || reasignacion.estado === 'error') && (
            <button type="button" onClick={() => void abrirEditor()} style={estiloBotonContorno}>Reasignar mesas</button>
          )}
        </div>

        {reasignacion.estado === 'cargando' && (
          <p role="status" style={{ ...estiloTexto, color: C.textMut }}>Cargando las mesas y los mozos…</p>
        )}

        {reasignacion.estado === 'error' && (
          <p role="alert" style={estiloErrorBanda}>{reasignacion.mensaje}</p>
        )}

        {reasignacion.estado === 'editando' ? (
          <EditorDeReasignacion
            turno={turno}
            reasignacion={reasignacion}
            onChange={(valores) => setReasignacion({ ...reasignacion, valores })}
            onGuardar={() => void guardar(reasignacion)}
            onCancelar={() => setReasignacion({ estado: 'cerrada' })}
          />
        ) : turno.asignaciones.length === 0 ? (
          <p style={{ ...estiloTexto, color: C.textMut }}>Sin mesas asignadas: los mozos ven todas las mesas.</p>
        ) : (
          <table style={{ borderCollapse: 'collapse', width: '100%' }}>
            <thead>
              <tr>
                <th scope="col" style={estiloCelda(true)}>Mesa</th>
                <th scope="col" style={estiloCelda(true)}>Mozo</th>
              </tr>
            </thead>
            <tbody>
              {ordenarMesas(turno.asignaciones.map((a) => ({ ...a, numero: a.mesaNumero }))).map((a) => (
                <tr key={a.mesaId}>
                  <td style={estiloCelda(false)}>{a.mesaNumero}</td>
                  <td style={estiloCelda(false)}>{a.mozoNombre}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <MovimientosDelTurno turno={turno} onTurnoCambio={onTurnoCambio} lecturas={lecturas} />

      <CierreDelTurno turno={turno} restauranteId={restauranteId} onCerrado={onCerrado} onTurnoCambio={onTurnoCambio} />
    </div>
  )
}

function EditorDeReasignacion({
  turno,
  reasignacion,
  onChange,
  onGuardar,
  onCancelar,
}: {
  turno: TurnoDeCaja
  reasignacion: Extract<Reasignacion, { estado: 'editando' }>
  onChange: (valores: ValoresDeAsignacion) => void
  onGuardar: () => void
  onCancelar: () => void
}) {
  const { preparacion, valores, guardando, error } = reasignacion
  const queNoSiguen = asignacionesQueNoSiguen(turno.asignaciones, preparacion.mesas, preparacion.mozos)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {queNoSiguen.length > 0 && (
        <ul
          aria-label="Asignaciones que no siguen"
          style={{
            margin: 0, padding: '10px 14px 10px 30px', background: C.orangeBg, border: `1px solid ${C.orange}`,
            borderRadius: 10, fontFamily: 'Inter,sans-serif', fontSize: 12.5, color: C.navy,
          }}
        >
          {queNoSiguen.map((a) => <li key={a.mesaId}>{textoDeAsignacionQueNoSigue(a)}</li>)}
        </ul>
      )}
      <AsignacionDeMesas
        mesas={preparacion.mesas}
        mozos={preparacion.mozos}
        valores={valores}
        onChange={onChange}
        deshabilitado={guardando}
      />
      {error && <p role="alert" style={estiloErrorBanda}>{error}</p>}
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" onClick={onGuardar} disabled={guardando} style={estiloBotonPrimario(guardando)}>
          {guardando ? 'Guardando…' : 'Guardar'}
        </button>
        <button type="button" onClick={onCancelar} disabled={guardando} style={estiloBotonSecundario(guardando)}>
          Cancelar
        </button>
      </div>
    </div>
  )
}

