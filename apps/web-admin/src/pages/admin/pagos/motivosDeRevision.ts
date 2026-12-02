/**
 * Qué le decimos al dueño de cada motivo de revisión. Describe lo que hace el backend (el webhook de Mercado Pago, en
 * payments.service.ts), no lo que se supone:
 * - sobre un pago cancelado: el pago sigue cancelado, no va a ninguna caja y la mesa no se toca.
 * - sobre una sesión cerrada: el pago queda aprobado, va a la caja del turno abierto (si lo hay) y la sesión y la mesa no se
 *   tocan, cubra o no el total. La sesión se cierra cuando se cobra completa o cuando alguien la cierra a mano, aunque no
 *   esté cubierta.
 * - sin turno abierto: el pago queda aprobado, sin caja y fuera del resumen de cualquier turno.
 * - cobrado de más: el pago queda aprobado, la mesa se cierra y la diferencia con el total hay que devolverla. Si además
 *   no había turno abierto, queda este motivo (es el que pide devolver plata).
 * Mercado Pago no entra al arqueo de ninguna caja: el resumen del turno lo muestra aparte, como informativo.
 * Del reembolso solo se dice lo que da la documentación de Mercado Pago (se hace en Mercado Pago, sobre el pago): no se
 * describen pasos de su panel.
 */
export interface TextoDeRevision {
  titulo: string
  que: string
  hacer: string
}

export const TEXTOS_DE_REVISION: Record<string, TextoDeRevision> = {
  'aprobado-sobre-cancelado': {
    titulo: 'Cobrado sobre un pago cancelado',
    que: 'Mercado Pago aprobó este pago, pero en MenYU ya estaba cancelado: la mesa se había cobrado o cerrado antes. El pago sigue cancelado y no entró a ninguna caja.',
    hacer: 'Devolvé la plata desde Mercado Pago (reembolso), buscando el pago por su número.',
  },
  'aprobado-sobre-sesion-cerrada': {
    titulo: 'Cobrado con la mesa ya cerrada',
    que: 'Mercado Pago aprobó este pago cuando la mesa ya estaba cerrada. Puede ser un cobro doble: la mesa se cierra cuando se cobra completa, y también cuando alguien la cierra a mano sin cobrarla entera. El pago quedó aprobado y, si había un turno abierto, entró a su caja (en el resumen del turno, aparte). La mesa no se tocó.',
    hacer: 'Revisá si esa mesa ya se pagó. Si ya estaba pagada completa, devolvé este pago desde Mercado Pago (reembolso). Si la cerraron a mano sin cobrarla, este pago es el cobro de la mesa.',
  },
  'aprobado-sin-turno': {
    titulo: 'Cobrado sin turno de caja abierto',
    que: 'Mercado Pago aprobó este pago y no había ningún turno de caja abierto. El pago quedó aprobado, sin caja, y no figura en el resumen de ningún turno.',
    hacer: 'No hay nada que devolver: la plata ya está en tu cuenta de Mercado Pago. Tenelo presente al conciliar la cuenta con las cajas.',
  },
  'aprobado-de-mas': {
    titulo: 'Cobrado de más',
    que: 'El comensal pagó con un monto que después bajó (por ejemplo, el mozo anuló un plato). Mercado Pago aprobó el pago por el monto anterior: el pago quedó aprobado y la mesa se cerró.',
    hacer: 'Devolvé la diferencia desde Mercado Pago con un reembolso parcial, buscando el pago por su número.',
  },
}

/** Para un motivo que este panel no conoce (uno nuevo del backend, o un pago marcado sin motivo). */
export const TEXTO_DE_REVISION_DESCONOCIDO: TextoDeRevision = {
  titulo: 'Marcado para revisión',
  que: 'Este pago quedó marcado para revisión.',
  hacer: 'Revisalo en Mercado Pago con su número de pago.',
}

export const textoDeRevision = (motivo: string | null): TextoDeRevision =>
  (motivo !== null && TEXTOS_DE_REVISION[motivo]) || TEXTO_DE_REVISION_DESCONOCIDO
