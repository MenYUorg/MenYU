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
