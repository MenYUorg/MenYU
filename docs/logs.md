# Logs del backend

Código: `apps/backend/src/logging/` (nestjs-pino). Se prende en `main.ts` con `bufferLogs: true` y `usarLogDePino(app)`; el módulo está en `AppModule` (`moduloDeLogs()`).

## Formato

- **Por defecto, en cualquier entorno** (producción, staging, local): una línea JSON por evento, todo por **stdout** (Railway marca como error lo que sale por stderr). `level` es la etiqueta (`info`, `warn`, `error`), el texto va en `message` y la hora en ISO.
- **Legible en local**: con `LOG_PRETTY=true` y con colores, con `pino-pretty`. Es devDependency (la imagen de Docker no la trae), así que solo se usa si se pide y se puede resolver; si no, sigue en JSON y avisa con una línea `warn`. No depende de `NODE_ENV`: el Dockerfile fija `NODE_ENV=production`, pero Railway carga el suyo y lo pisa (en staging vale `staging`).
- **Tests** (`NODE_ENV=test`): callado, salvo que se defina `LOG_LEVEL`.
- **Nivel**: `LOG_LEVEL` = `error` | `warn` | `info` | `debug`. Sin definir: `info` con `NODE_ENV=production` y `debug` con cualquier otro valor (también `staging`).

## Id de correlación

- Cada request tiene un `reqId`, que sale en **todas** sus líneas (también las de los `new Logger(...)` de los services) y en el header de respuesta `x-request-id` (expuesto por CORS).
- Se reutiliza el `x-request-id` entrante (Mercado Pago manda uno en el webhook) solo si es de 8 a 64 caracteres `A-Z a-z 0-9 _ -`; si no, es un UUID nuevo.
- La línea de cierre (`request completed`) sale `error` con 5xx e `info` con todo lo demás (los 4xx, como el 409 de las reglas de negocio, no son `warn`). `/health` no se loguea.
- Los logs del gateway (Socket.io) no tienen request: llevan el `socket.id` en el mensaje.
- En Railway: filtrar por `@reqId:<id>` con el id del header de una respuesta.

## Qué no se loguea

- Del request: solo método, path **sin query** (ahí viajan el `code` y el `state` del OAuth de Mercado Pago) y los headers `user-agent`, `content-type`, `content-length` y `origin`. Nunca `authorization`, `cookie` ni `x-signature`. No se loguean bodies.
- Campos `code`, `state`, `token`, `access_token`, `refresh_token` y `key` salen como `[REDACTED]` (`redact` de pino).
- Texto libre (mensajes): emails, JWT, `Bearer …` y `?key=`/`?token=`… se enmascaran (`logging/redactar.ts`). Es una red de seguridad: no loguees datos personales a propósito.
- Errores (`err`): solo `type`, `message` (redactado y recortado), `code`, `status` y la pila. El serializador por defecto de pino copia todas las propiedades del error (`requestBodyValues` del SDK de IA, los valores de una consulta de Prisma): este no. De un error de Prisma solo sale el código (`Error de Prisma P2002`).
- No hay un filtro global de excepciones: las respuestas de error de la API no cambian (lo comprueba `logging.spec.ts`).
