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
