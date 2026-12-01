# Revisión de bugs — Correcciones de la tanda 5 (asistente de mesa)

Rama: `fix/revision-bugs` (sobre `main` en `ed9477e`, más la tanda 4), 2026-12-01. **Cambios sin commitear.** Los hallazgos están en [09-asistente.md](09-asistente.md).

Regla de trabajo: cada arreglo lleva un test que **falla antes y pasa después**.

Decisiones del equipo (2026-12-01, "sí a todas"): tope diario **por restaurante y por IP** además del global (**B-91**); recortar la descripción de cada plato en el contexto (**B-93**); borrar las preguntas guardadas a los 90 días y sumar un párrafo a `/privacidad` (**B-94**); devolver el intento cuando el proveedor falla antes del primer texto (**B-108**, contradice la spec); dejar los ingredientes y extras fuera del contexto (**B-109**).

## Qué se corrigió

| ID | Qué cambia para quien usa la app | Cómo |
|---|---|---|
| **B-91** | Un local no deja sin asistente a los demás: cada restaurante tiene su tope diario (100) y cada IP sin mesa, el suyo (30 por día, además de las 10 cada 15 minutos) | `registro-asistente.service.ts`, `limite-por-ip.service.ts`, `configuracion.ts` |
| **B-92** | Las preguntas simultáneas se responden todas: antes, 20 a la vez daban 4 respuestas y 16 "muchas consultas" | Un bloqueo de Postgres (`pg_advisory_xact_lock`) en lugar de la transacción serializable; los topes se cuentan justo. Quien no consigue su turno en 2 segundos (`lock_timeout`) recibe "muchas consultas" y no queda registrado: sin ese tope, los que esperaban ocupaban las conexiones del pool |
| **B-93** | Una carta grande ya no multiplica el costo de cada pregunta: la descripción de cada plato entra cortada a 300 caracteres, y si el contexto pasa de 60.000 queda un aviso en el log | `contexto.service.ts`; el aviso del log sale una vez por hora y restaurante. **El tamaño total no tiene tope duro, solo aviso:** `infoAdicional` (500), `acompanamiento` (200) y `nombre` (120) siguen enteros y no hay máximo de platos |
| **B-94** | Las preguntas y respuestas se borran a los 90 días (junto con la sesión de mesa a la que estaban atadas); `/privacidad` dice que van a Gemini y que se guardan; el comentario y la spec ya no dicen "anónimo" | `registro-asistente.service.ts` (`borrarLoVencido`: al arrancar, cada hora y con las preguntas, sin hacer esperar a nadie), `PrivacidadPage.tsx`, spec, `.env.example` |
| **B-95** | Si el local apaga el asistente con el chat abierto, el chat se cierra y la carta vuelve a andar | `BotonDelAsistente.tsx` |
| **B-96** | Si el modelo se cuelga, el comensal recibe el error "no pudo responder" (antes, un 200 con un corte y el motivo interno) y queda una línea en el log | `proveedor.service.ts`; el tiempo es `ASISTENTE_TIMEOUT_MS` |
| **B-97** | Un historial inventado ya no puede inflar lo que se le paga al modelo: cada turno tiene su tope y todo el historial, 12.000 caracteres (se van los turnos más viejos) | `asistente.service.ts` |
| **B-98** | No se pueden cargar más de 30 preguntas frecuentes (las que pasaban de 30 nunca llegaban al asistente): el panel dice "Cargaste N de 30" y, con 30, pide borrar alguna; el backend responde 409 | `preguntas-frecuentes.service.ts`, `PreguntasFrecuentes.tsx` |
| **B-99** | El token de una mesa ya cerrada da `403 sesion_invalida` (el chat reintenta sin token, como siempre): ya no esquiva el límite por IP | `asistente.service.ts` |
| **B-100** | Con el límite por IP, la pregunta vuelve al campo (antes se perdía) | `avisos.ts` |
| **B-101** | Si se cerró "Abriendo el asistente…" y después falla la descarga, no aparece ningún aviso ni se lleva el foco; el próximo toque lo intenta de nuevo | `BotonDelAsistente.tsx` (`LimiteDelChat`) |
| **B-102** | Con la mesa cobrada y el chat abierto, el chat se cierra: queda solo la tarjeta de gracias y el teclado no se atrapa | `hooks/useMesaTerminada.ts`, `App.tsx`, `BotonDelAsistente.tsx` |
| **B-103** | El aviso "no está disponible por hoy" o "ya no está disponible en este restaurante" se levanta al volver a abrir el chat (la pregunta vuelve al campo); el límite de la mesa sigue valiendo | `avisos.ts` (`pasajero`), `asistenteStore.ts` (`liberarBloqueo`), `PanelDelAsistente.tsx` |
| **B-104** | Lo que se escribe mientras se guarda (horarios, formas de pago, una pregunta frecuente nueva) ya no se pierde | `InformacionLocalForm.tsx`, `PreguntasFrecuentes.tsx` |
| **B-107** | Las `＝＝＝` de ancho completo y los caracteres invisibles entre `=` ya no se parecen al delimitador del bloque de datos | `comoDato` en `contexto.service.ts` |
| **B-108** | Si el proveedor falla antes del primer texto (cupo agotado, error, tiempo vencido) o no se puede armar el contexto, el intento no cuenta para la mesa, el restaurante ni el tope global: durante una caída, "Reintentar" ya no gasta las 20 de la mesa. **Contradice lo que pedía la spec** (la spec se actualizó). Un error a mitad de la respuesta sí cuenta: ya se gastó. **El contador por IP (en memoria) sí lo cuenta**: sin token, diez "Reintentar" seguidos durante una caída llegan a `limite_ip` | `asistente.service.ts`, `registro-asistente.service.ts` (`descartar`) |
| **B-110** | Una prueba con el Gemini simulado ya no puede guardarse en `docs/asistente/evaluacion/` ni bloquear la corrida real: sin `--salida` fuera de esa carpeta, el script se niega | `evaluar.mjs`, `gemini-simulado.cjs` |
| **B-111** | Dos altas simultáneas de la información del local no dan 500: la segunda se guarda como edición | `informacion-local.service.ts` |

## Lo que se dejó anotado

| ID | Por qué no se corrigió |
|---|---|
| **B-105** | El contador por IP guarda unos 800 bytes por dirección durante 15 minutos (y ahora 24 horas para el tope diario: unos 800 bytes más por dirección): 200.000 direcciones distintas serían unos 300 MB. Es un ataque grande, que la plataforma frenaría antes; se mira si aparece. El contador está en memoria: cada deploy lo pone en cero y, con varias réplicas, cada una cuenta aparte. |
| **B-106** | Si el cliente corta a mitad de la respuesta, la fila queda sin respuesta ni tokens aunque el modelo haya gastado: afecta al costo medido, no a los límites (el intento sí cuenta). |
| **B-109** | La carta muestra ingredientes, extras y alérgenos que el asistente no conoce. Es una decisión de producto (aumenta el contexto); la spec lo deja como trabajo futuro. |

## Para tener en cuenta al publicar

- **No hay cambios de base de datos.** Backend y frontends se pueden publicar en cualquier orden, con una salvedad: un web-cliente viejo recibe `limite_ip` y `no_disponible_hoy` con los mismos códigos de antes, así que no se rompe.
- **Variables nuevas del backend (todas opcionales, con su valor por defecto):** `ASISTENTE_MAX_PREGUNTAS_DIA_RESTAURANTE=100`, `ASISTENTE_MAX_PREGUNTAS_DIA_IP=30`, `ASISTENTE_TIMEOUT_MS=30000` y `ASISTENTE_RETENCION_DIAS=90`. Están en `.env.example`.
- **Al primer deploy se borran las preguntas guardadas de más de 90 días** (la primera pregunta después de arrancar dispara la limpieza). Si hay algo de lo que ya existe que se quiera conservar para la evaluación, exportarlo antes.
- **El tope por restaurante (100) es un tercio del global (300):** tres locales con mucho uso lo agotan igual. Si el piloto es de un solo local, 100 por día alcanza; si se esperan más, subir `ASISTENTE_MAX_PREGUNTAS_DIA` junto con el de cada restaurante.
- **El texto de `/privacidad` tiene que aprobarlo el equipo** antes de publicarse (la fecha de vigencia quedó en el 1 de diciembre de 2026: ajustarla al día de la publicación). Dice que lo que se le escribe al asistente se envía a Gemini y que, en el plan gratuito, Google puede usarlo para mejorar sus productos.
- **Mientras el bloqueo de Postgres está tomado, las preguntas de todos los locales hacen fila** (la sección protegida son dos `count` y un insert: milisegundos). Si una espera más de 3 segundos por una conexión o 5 por el turno, esa pregunta recibe `no_disponible_momentaneamente` y no queda registrada.
- **El contador por IP sigue en memoria:** con más de una réplica de Railway, cada una cuenta aparte, y un reinicio lo borra. El tope por restaurante y el global sí están en Postgres.

## Lo que encontró la revisión independiente (`revisor`)

Aprobada con observaciones, sin bloqueantes. Se corrigió, con su test:

- **Sin tiempo máximo en el bloqueo de B-92** (media): el `timeout` de la transacción no corta la espera del bloqueo y `maxWait` no se aplica con el adaptador de `pg`; con una transacción lenta, todos los que esperaban fallaban juntos y ocupaban las conexiones del pool (una consulta de otra ruta quedó 5,9 segundos esperando). Ahora el que espera tiene `lock_timeout` de 2 segundos (verificado contra Postgres: Prisma lo trae como `P2010` con `meta.code` `55P03`) y se traduce a "muchas consultas". Hay un e2e con otra transacción sosteniendo el bloqueo.
- **Un emoji partido por un recorte** dejaba la mitad suelta en el prompt (podía hacer fallar todas las preguntas de un local si el proveedor la rechaza): `texto.ts` recorta sin partir pares, en la descripción del plato y en los topes del historial.
- **La fila quedaba contada si fallaba el armado del contexto**, aunque no se llamara al modelo: ahora se devuelve.
- **El aviso de tamaño del contexto salía en cada pregunta** de ese local: ahora, una vez por hora y restaurante.
- **"Se borran solas a los 90 días" no era cierto** si nadie preguntaba: la limpieza ahora corre al arrancar y cada hora (con `unref`, no retiene el proceso).
- **Tests flojos:** el de B-101 pasaba por casualidad (la precarga del toque ya llamaba al cargador), el del corte a mitad de respuesta aceptaba `abort` o `error`, y el de la limpieza dependía de un `setTimeout` fijo: los tres se hicieron estrictos.
- **Menores:** el contador decía "Cargaste 35 de 30" a un local que ya tenía más de 30 (ahora dice que el asistente usa las primeras 30) y `evaluar.mjs` rechazaba una `--salida` en otro disco de Windows.

Quedó anotado, sin corregir:

- **El bloqueo serializa los intentos de todos los restaurantes** (un par de consultas por pregunta, milisegundos): aceptable con unas 300 preguntas por día. Los que esperan siguen ocupando una conexión hasta 2 segundos. Conviene, aparte, ponerle `connectionTimeoutMillis` al `Pool` de `pg` en `PrismaService` (afecta a toda la API, así que no se tocó acá).
- **B-108 sin token de mesa:** no hay límite por IP, así que durante una caída un script con un token activo puede repetir preguntas que fallan sin que cuenten (cuestan una consulta al registro y un borrado, no al proveedor). Con timeout, Google probablemente ya cobró la entrada y el intento igual se devuelve.
- **B-98:** entre el `count` y el `create` hay una carrera (dos altas simultáneas con 29 cargadas dejan 31); solo carga gente del panel.
- **B-111:** con un solo campo único, Prisma hace un `ON CONFLICT` nativo y probablemente nunca da `P2002`: el reintento es inofensivo pero quizá no se ejecute nunca.
- **Foco:** al reabrir el chat en una compu tras levantar un bloqueo, el foco cae en el diálogo y no en el campo; al apagar el asistente con el chat abierto el foco cae en el `<body>`; al agregar la pregunta 30 en el panel no se alcanza a ver "Pregunta agregada". Sin pruebas en navegador.
- **No se probó** si Google cobra los pedidos cortados por tiempo ni si rechaza un par sustituto suelto (el recorte lo evita igual).

## Verificación

- **Backend:** `tsc` sin errores. Pruebas unitarias de todo el backend: 3.302 pasan (tres suites fallaron por el `EBUSY` de OneDrive al cargar sus dependencias y pasaron al repetirlas aisladas). Las líneas y ramas nuevas están cubiertas al 100 % por las unitarias (SonarCloud no cuenta los e2e): 219 de 219.
- **e2e contra una base descartable** (`src/asistente/asistente.e2e-spec.ts`, nuevo): 11 pruebas con el modelo simulado, entre ellas 20 preguntas a la vez (todas responden), el límite de la mesa justo con 10 a la vez, el tope por restaurante y el global justo, el token de una mesa cerrada, el intento que se devuelve y el que no, el borrado a los 90 días y un turno ocupado por otra transacción (responde "muchas consultas" a los 2 segundos y la pregunta siguiente anda). Junto con `src/test`, 12 pruebas en verde. Sin llamadas al proveedor real.
- **web-cliente:** `tsc` y lint limpios, 1.391 pruebas pasan (un archivo falló por `EBUSY` y pasó aislado).
- **web-admin:** `tsc` y lint limpios, 1.193 pruebas pasan (un archivo falló por `EBUSY` y pasó aislado).
- **web-auth:** `tsc` y lint limpios, 111 pruebas pasan.
- **Cobertura de las líneas y ramas nuevas** (misma cuenta que SonarCloud): backend 219/219 y frontends 131/131 (100 %).
- **`evaluar.mjs` con el Gemini simulado:** sin `--salida` y con una `--salida` dentro de `docs/asistente/evaluacion/` se niega antes de abrir la base; con una `--salida` afuera sigue su camino. No se hizo ninguna llamada al modelo real.

## Para probar en staging (con un navegador)

1. **B-92:** con el asistente prendido, mandar varias preguntas casi juntas desde dos celulares de la misma mesa: todas deberían responderse.
2. **B-95:** abrir el chat en la carta, apagar el asistente desde web-admin y esperar a que la carta se actualice sola (o cambiar cualquier plato): el chat se cierra y la carta vuelve a responder al toque.
3. **B-102:** con el chat abierto en una mesa, cobrar o cerrar la mesa desde web-staff: debe quedar solo la tarjeta de gracias.
4. **B-101:** en las herramientas del navegador, limitar la red a "Slow 3G", abrir el asistente por primera vez, cerrar "Abriendo el asistente…" y cortar la red: no debe aparecer ningún aviso.
5. **B-98 y B-104:** cargar 30 preguntas frecuentes y ver el mensaje; escribir en horarios mientras se guarda.
6. **B-94:** leer `/privacidad` (y aprobar el texto).
