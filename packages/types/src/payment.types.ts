export type EstadoPago = 'pendiente' | 'aprobado' | 'rechazado' | 'cancelado'

export interface Pago {
  id: string
  pedidoId: string
  monto: number
  metodo: string
  estado: EstadoPago
  referenciaExterna: string | null
  createdAt: string
}

/** Estado de la conexión de Mercado Pago de un restaurante (`GET /payments/mercadopago/oauth/estado`). Nunca trae tokens. */
export interface EstadoConexionMercadoPago {
  conectado: boolean
  /** Cuándo vence el access token; se renueva solo. Null si no está conectado. */
  venceEn: string | null
  /** Cuándo se desconectó porque Mercado Pago rechazó el acceso; null si nunca o si ya reconectó. */
  desconectadoEn: string | null
}

/** Un pago marcado para revisión, como lo devuelve `GET /payments/requieren-revision`. */
export interface PagoParaRevision {
  pagoId: string
  sesionId: string
  mesaNumero: string
  monto: number
  metodo: string
  estado: string
  /** Por qué se marcó (common/motivo-revision.constant.ts del backend); null en un pago marcado sin motivo. */
  motivo: string | null
  /** El número de pago de Mercado Pago, para buscarlo en su cuenta. */
  referenciaExterna: string | null
  fechaCobro: string | null
  creadoEn: string
}
