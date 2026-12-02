// Por qué un pago quedó con `requiereRevision` (lo marca el webhook de Mercado Pago). Se guarda el primero. La única
// excepción: 'aprobado-de-mas' reemplaza a 'aprobado-sin-turno' marcado en esa misma notificación, porque es el único de
// los dos que pide devolver plata. Cualquier otro motivo previo se respeta.

/** MP aprobó un pago que ya estaba cancelado: el pago sigue cancelado y hay que devolver la plata a mano. */
export const MOTIVO_REVISION_APROBADO_SOBRE_CANCELADO = 'aprobado-sobre-cancelado' as const
/** MP aprobó un pago de una sesión ya cerrada, cubra o no el total: queda aprobado, sin tocar la sesión ni la mesa. */
export const MOTIVO_REVISION_APROBADO_SOBRE_SESION_CERRADA = 'aprobado-sobre-sesion-cerrada' as const
/** MP aprobó un pago sin turno abierto en el restaurante (#358): queda aprobado, pero sin caja. */
export const MOTIVO_REVISION_APROBADO_SIN_TURNO = 'aprobado-sin-turno' as const
/**
 * MP aprobó y lo cobrado supera el total de la sesión (el monto del pago quedó viejo, p. ej. el mozo anuló un plato
 * después de crear la preferencia): el pago queda aprobado y la mesa se cierra; hay que devolver la diferencia.
 */
export const MOTIVO_REVISION_APROBADO_DE_MAS = 'aprobado-de-mas' as const

export type MotivoRevision =
  | typeof MOTIVO_REVISION_APROBADO_SOBRE_CANCELADO
  | typeof MOTIVO_REVISION_APROBADO_SOBRE_SESION_CERRADA
  | typeof MOTIVO_REVISION_APROBADO_SIN_TURNO
  | typeof MOTIVO_REVISION_APROBADO_DE_MAS
