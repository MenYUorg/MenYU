export const ESTADO_PAGO_APROBADO = 'aprobado' as const
export const ESTADO_PAGO_PENDIENTE = 'pendiente' as const
export const ESTADO_PAGO_RECHAZADO = 'rechazado' as const
export const ESTADO_PAGO_CANCELADO = 'cancelado' as const

/**
 * Hasta cuándo un pago de Mercado Pago pendiente se considera "en curso" (el comensal puede estar pagando en su
 * celular). Las preferencias no vencen: uno más viejo suele ser un checkout abandonado.
 */
export const MP_PENDIENTE_RECIENTE_MS = 30 * 60 * 1000
