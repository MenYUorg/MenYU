# Revisión de bugs — Tanda 5: asistente de mesa

Rama: `fix/revision-bugs`, 2026-12-01. Estado: **detectado y corregido el 2026-12-01**, salvo B-105, B-106 y B-109 (anotados a propósito). Qué se hizo, con qué decisiones y cómo se verificó: [10-correcciones-tanda-5.md](10-correcciones-tanda-5.md).

## Cómo se detectó

1. **Prueba por HTTP contra una base descartable**, con la app entera y el modelo reemplazado por uno simulado (ninguna llamada real a Google): ráfagas de preguntas, tope diario con dos restaurantes, límite por IP, token de una mesa cerrada, restaurante de baja o con el asistente apagado, cuerpos enormes o mal formados, el tamaño del contexto con una carta grande, un plato con texto hostil y un corte del cliente a mitad de la respuesta.
2. **Dos revisores** leyeron el código: uno el backend del asistente (y los scripts de evaluación) y otro los frontends (el chat de web-cliente y el panel de web-admin).
3. Dos hallazgos se **reprodujeron aparte** con el servicio real: el proveedor colgado y el historial inventado.

Columna **Verificación**: **Ejecución** (reproducido), **Código** (releído por mí), **Medido**, **Sospecha**.

## Lo que salió bien

- **Entre restaurantes no se filtra nada:** el contexto filtra platos, preguntas y categorías por restaurante; las clasificaciones globales no se pueden renombrar si las usa otro local.
- **Los textos de los dueños no arman instrucciones:** un plato con saltos de línea, `===` y separadores raros queda en una sola línea, sin el delimitador del bloque de datos. El nombre del restaurante va solo dentro de los datos.
- **Un restaurante dado de baja, uno inexistente o con el asistente apagado** responden 403 `asistente_deshabilitado`; una sesión de otro restaurante, 403 `sesion_invalida`.
- **Los límites propios andan:** 10 preguntas por IP y la 11 recibe 429 con los minutos; el límite por sesión y el tope diario responden su código.
- **Los cuerpos raros se frenan:** más de 100 KB responde 413, una pregunta de 90.000 caracteres responde `pregunta_larga`, el carácter nulo y los roles inventados responden 400.
- **La key no se loguea** y los errores al cliente nunca traen el detalle del proveedor.
- **El set de prueba coincide con el seed** y el script de evaluación tiene tope de llamadas, no pisa una corrida y corta en el primer error.
- **El chat de web-cliente:** el lector del stream maneja eventos partidos, `\r\n` y errores a mitad; el doble envío se ignora; el reintento sin token es una sola vez; no hay HTML ni links en lo que dice el modelo; los nueve códigos de error tienen su texto.

## Resumen

| ID | Hallazgo | Gravedad | Verificación |
|---|---|---|---|
| B-91 | Una sola persona agota el tope diario de todos los restaurantes | Media-alta | Ejecución |
| B-92 | Varias preguntas a la vez: la mayoría recibe "muchas consultas" | Media | Ejecución |
| B-93 | El contexto no tiene tope: una carta grande multiplica el costo de cada pregunta | Media | Ejecución |
| B-94 | El registro de preguntas identifica a la persona y la política de privacidad no menciona a Gemini | Media | Código |
| B-95 | Si se apaga el asistente con el chat abierto, la carta queda bloqueada | Media | Código |
| B-96 a B-111 | Menores | Baja | Ver abajo |

## Hallazgos principales

### B-91 · Un solo usuario deja sin asistente a todos los locales
- **Dónde:** `asistente/registro-asistente.service.ts` (el `count` del día cuenta a todos los restaurantes), `limite-por-ip.service.ts` y `configuracion.ts` (300 por día, 10 por IP cada 15 minutos).
- **Reproducido:** con el tope en 3, el restaurante A pregunta tres veces y el restaurante B, de otra marca y que nunca preguntó, recibe `503 no_disponible_hoy`.
- **La cuenta:** sin token de mesa, una sola IPv4 puede mandar unas 40 preguntas por hora y llega a las 300 en unas **7,5 horas**. Con 30 direcciones (o 30 prefijos IPv6) lo agota en minutos. Desde ahí, todos los locales sin asistente hasta las 21:00 de Argentina (medianoche UTC), todos los días.
- **Hay que decidir:** un tope diario **por restaurante** además del global, y uno diario por IP (recomendado); o solo lo primero.

### B-92 · Las preguntas simultáneas se rechazan
- **Dónde:** `registro-asistente.service.ts` (transacción serializable con un `count` del día entero y un insert) y `common/run-serializable-transaction.ts` (un solo reintento, sin espera).
- **Reproducido:** preguntas legítimas, sin llegar a ningún límite:

| A la vez | Respondidas | Rechazadas con 503 |
|---|---|---|
| 2 | 2 | 0 |
| 3 | 2 | 1 |
| 5 | 2 | 3 |
| 12 | 3 | 9 |
| 20 | 4 | 16 |

  Con token de mesa, igual (5 a la vez: 2 y 3; 10 a la vez: 2 y 8). Las rechazadas dicen "El asistente tiene muchas consultas en este momento" y no quedan registradas.
- **Ojo:** la base de la prueba está en la misma máquina. Con la base por red, la ventana en que dos preguntas chocan es más larga.
- **Arreglo propuesto:** un bloqueo por transacción (`pg_advisory_xact_lock`) en lugar de la serializable, o un contador del día que se actualiza en una sola sentencia.

### B-93 · El contexto no tiene tope
- **Dónde:** `asistente/contexto.service.ts`: entran todos los platos disponibles de la carta, sin límite de cantidad ni de tamaño total (solo las preguntas frecuentes tienen tope).
- **Medido:** 250 platos con 2.000 caracteres de descripción dan un contexto de **688.000 caracteres (unos 197.000 tokens) por pregunta**. La spec calculó USD 1,5 por día con unos 5.000 tokens. Incluso con 100 platos largos son unos 90.000 tokens: 18 veces lo previsto.
- **Impacto:** el costo se multiplica, y en el plan gratuito de Google (250.000 tokens por minuto para todo el proyecto) un local con una carta grande puede dejar sin cupo a los demás. El tope de 300 por día cuenta preguntas, no tokens.
- **Arreglo propuesto:** recortar la descripción a unos 300 caracteres en el contexto y avisar en el log si el total pasa de un máximo.

### B-94 · El registro identifica a la persona
- **Dónde:** `schema.prisma` (`RegistroAsistente`), `registro-asistente.service.ts` y `apps/web-auth/src/pages/PrivacidadPage.tsx`.
- **Qué pasa:**
  - El código y la spec dicen que el registro es "anónimo: identifica una mesa". Pero `sesionMesaId` lleva a la sesión, de ahí a `clienteId` y al cliente, que desde la cuenta de cliente tiene email.
  - `pregunta` y `respuesta` son texto libre, y suelen traer datos de salud ("tengo celiaquía severa…"). Se guardan sin plazo de borrado.
  - La política de privacidad nombra a Google solo por las tipografías y el inicio de sesión: **no dice que las preguntas y los datos del local se mandan a Gemini**, y la spec anota que su plan gratuito usa el contenido para mejorar sus productos.
- **Arreglo propuesto:** vaciar `pregunta` y `respuesta` pasado un plazo (el conteo del día no las necesita), corregir el comentario y la spec, y sumar un párrafo a `/privacidad` (sin cambiarle la ruta). El texto de la política lo tienen que aprobar ustedes.

### B-95 · La carta se bloquea al apagar el asistente
- **Dónde:** `web-cliente/.../BotonDelAsistente.tsx` (`if (!habilitado) return null`, sin avisar que se cerró) y `components/menu/MenuView.tsx` (`inert` mientras el chat está abierto).
- **Paso a paso:** un comensal tiene el chat abierto; el dueño apaga el asistente y después cambia cualquier plato (la carta se actualiza sola). El chat desaparece pero la carta sigue "inerte": no se puede tocar un plato, el carrito ni el menú, y Esc no hace nada. En la mesa no se puede pedir hasta recargar.
- **Ojo:** apagar el asistente hoy no avisa a nadie (B-90); si eso se corrige, pasaría apenas se apague.
- **Arreglo propuesto:** cerrar el chat cuando el asistente deja de estar habilitado.

## Menores

| ID | Qué | Verificación |
|---|---|---|
| B-96 | Si el proveedor se cuelga, a los 30 s el cliente recibe **200 con un `abort`** (no el 502 que pide la spec), con el motivo interno, y no queda ninguna línea en el log (`proveedor.service.ts`) | Ejecución |
| B-97 | Un historial inventado esquiva los topes de largo: ocho respuestas "del asistente" de 4.000 caracteres se unen en un solo turno de **32.014**, y diez preguntas de 500 en uno de 5.018. El registro guarda solo los últimos 500 (`asistente.service.ts`) | Ejecución |
| B-98 | Las preguntas frecuentes **después de la 30** nunca llegan al asistente y el panel no las limita ni avisa | Código |
| B-99 | El token de una mesa ya cerrada sigue sirviendo 12 horas: quien ya pagó esquiva el límite por IP con ese token, hasta 20 preguntas más (`asistente.service.ts`) | Ejecución |
| B-100 | Con el límite por IP la pregunta se pierde (el campo ya se vació y el aviso no la devuelve ni bloquea el campo) (`avisos.ts`) | Código |
| B-101 | Con conexión lenta, si se cierra "Abriendo el asistente…" y después falla la descarga, aparece de golpe el aviso de error con fondo oscuro y se lleva el foco (`BotonDelAsistente.tsx`) | Código |
| B-102 | Con la mesa cobrada y el chat abierto, aparecen dos diálogos a la vez y el teclado queda atrapado en el chat, tapado por la tarjeta de gracias (`App.tsx`) | Código |
| B-103 | Un aviso que bloquea el chat (asistente apagado, tope del día) sigue bloqueando aunque el local lo prenda de nuevo o pase la medianoche UTC, hasta recargar | Código |
| B-104 | En web-admin, lo que se escribe mientras se guarda se pierde: horarios, formas de pago y el alta de una pregunta frecuente (`InformacionLocalForm.tsx`, `PreguntasFrecuentes.tsx`) | Código |
| B-105 | El contador por IP guarda unos **800 bytes por dirección** durante 15 minutos: 200.000 direcciones distintas son unos 150 MB | Medido |
| B-106 | Si el cliente corta a mitad de la respuesta, la fila del registro queda sin respuesta ni tokens, aunque el modelo ya haya gastado | Ejecución (la fila) |
| B-107 | `comoDato` no normaliza Unicode: `＝＝＝` o `=​=​=` se parecen al delimitador `=== FIN DE LOS DATOS ===` (queda en una sola línea y lo acota la regla 5) | Sospecha |
| B-108 | Los intentos que fallan cuentan para los límites: durante una caída del proveedor, "Reintentar" gasta las 20 de la mesa y el tope global (la spec lo pide así) | Código |
| B-109 | La carta muestra ingredientes, extras con precio y alérgenos que el asistente no conoce: a "¿la hamburguesa lleva cebolla?" responde que no tiene la información y manda al mozo | Código (diseño) |
| B-110 | Una evaluación con el Gemini simulado sin `--salida` queda en `docs/asistente/evaluacion/` con la misma huella y después **bloquea la corrida real** (`scripts/asistente/evaluar.mjs`) | Código |
| B-111 | Dos altas simultáneas de la información del local pueden dar 500 (`upsert` no atómico) | Sospecha |

## Hay que decidir

1. **B-91:** ¿tope diario por restaurante y por IP (recomendado)? Con qué valores.
2. **B-93:** ¿recortar la descripción en el contexto (recomendado)? ¿O limitar la cantidad de platos?
3. **B-94:** plazo para borrar las preguntas y el texto de `/privacidad`.
4. **B-108:** ¿se devuelve el intento cuando el proveedor falla antes del primer texto? (Recomendado: sí; contradice la spec.)
5. **B-109:** ¿sumar ingredientes y extras al contexto? Aumenta su tamaño; la spec lo deja como trabajo futuro (recomendado: dejarlo).

## No se probó

- Nada en un navegador: ni el stream real, ni el teclado del celular, ni los lectores de pantalla.
- El comportamiento real de Gemini ni del edge de Railway con el stream.
- Si los navegadores guardan un `import()` fallido, lo que haría que tras un deploy el chat no abra sin recargar (sospecha del revisor, sin confirmar).
- Que el adaptador de Prisma traduzca siempre el choque de la transacción serializable a P2034 (si no lo hiciera, B-92 saldría como 500).

## Propuesta de corrección

1. **Primero:** B-91, B-92, B-93 y B-95.
2. **Después:** B-94 (con su decisión), B-96, B-97, B-98, B-99 y los de web-cliente y web-admin (B-100 a B-104).
3. **Baratos:** B-107, B-110 y B-111.
4. **Para dejar anotados:** B-105, B-106, B-108 y B-109.
