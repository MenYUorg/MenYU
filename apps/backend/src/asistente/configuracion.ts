// Las variables de entorno del endpoint del asistente (docs/asistente/specs/asistente.md, "Límites de uso"). Se leen en
// cada pedido, como el resto del backend: cambiar un límite en Railway no pide tocar código.

/** El modelo de la Fase 0 de la spec. Se cambia con ASISTENTE_MODELO, sin tocar código. */
export const MODELO_POR_DEFECTO = 'gemini-3.1-flash-lite'

export interface ConfiguracionDelAsistente {
  modelo: string
  /** Largo máximo de la pregunta (el último mensaje del usuario). */
  maxCaracteresPregunta: number
  /** El backend se queda con los últimos N mensajes del historial: trunca, no rechaza. */
  maxMensajesHistorial: number
  /** `maxOutputTokens` de cada respuesta. */
  maxTokensRespuesta: number
  /** Preguntas por sesión de mesa (con token): la N+1 es `429 limite_sesion`. */
  maxPreguntasSesion: number
  /** Preguntas por IP (sin token de mesa) en cada ventana: la N+1 es `429 limite_ip`. */
  limitePorIp: number
  /** La ventana del límite por IP, en segundos. */
  ventanaPorIpSegundos: number
  /** Preguntas por día UTC, entre todos los restaurantes: la N+1 es `503 no_disponible_hoy`. */
  maxPreguntasDia: number
  /** Preguntas por día UTC de un restaurante: el que llega a su tope no deja sin asistente a los demás (B-91). */
  maxPreguntasDiaPorRestaurante: number
  /** Preguntas por día de una IP sin token de mesa, además de la ventana corta: la N+1 es `429 limite_ip` (B-91). */
  maxPreguntasDiaPorIp: number
  /** Cuánto se espera al modelo, en milisegundos, antes de darlo por colgado. */
  timeoutMs: number
  /** A los cuántos días se borran las preguntas y respuestas guardadas (B-94). */
  retencionDias: number
}

/** Un entero mayor que cero de la env; si falta o no lo es, el valor por defecto. */
function enteroPositivo(nombre: string, porDefecto: number): number {
  const valor = Number(process.env[nombre])
  return Number.isInteger(valor) && valor > 0 ? valor : porDefecto
}

export function configuracionDelAsistente(): ConfiguracionDelAsistente {
  return {
    modelo: process.env.ASISTENTE_MODELO?.trim() || MODELO_POR_DEFECTO,
    maxCaracteresPregunta: enteroPositivo('ASISTENTE_MAX_CARACTERES_PREGUNTA', 500),
    maxMensajesHistorial: enteroPositivo('ASISTENTE_MAX_MENSAJES_HISTORIAL', 10),
    maxTokensRespuesta: enteroPositivo('ASISTENTE_MAX_TOKENS_RESPUESTA', 500),
    maxPreguntasSesion: enteroPositivo('ASISTENTE_MAX_PREGUNTAS_SESION', 20),
    limitePorIp: enteroPositivo('ASISTENTE_THROTTLE_LIMITE', 10),
    ventanaPorIpSegundos: enteroPositivo('ASISTENTE_THROTTLE_TTL', 900),
    maxPreguntasDia: enteroPositivo('ASISTENTE_MAX_PREGUNTAS_DIA', 300),
    maxPreguntasDiaPorRestaurante: enteroPositivo('ASISTENTE_MAX_PREGUNTAS_DIA_RESTAURANTE', 100),
    maxPreguntasDiaPorIp: enteroPositivo('ASISTENTE_MAX_PREGUNTAS_DIA_IP', 30),
    timeoutMs: enteroPositivo('ASISTENTE_TIMEOUT_MS', 30_000),
    retencionDias: enteroPositivo('ASISTENTE_RETENCION_DIAS', 90),
  }
}
