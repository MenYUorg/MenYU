# Revisión de bugs — Tanda 3: login y permisos

Rama: `fix/revision-bugs`, 2026-11-30. Estado: **B-42 a B-48, B-50 a B-57 y B-60 corregidos (ver [06-correcciones-tanda-3.md](06-correcciones-tanda-3.md)); B-49, B-58 y B-59 pendientes.** Lo que sigue describe el código como estaba antes de corregirlo.

## Cómo se detectó

1. **Prueba por HTTP contra una base descartable.** La app entera del backend, con dos marcas, varias sucursales y todos los roles: cerca de 1.900 pedidos intentando ver o cambiar cosas de otro local, de otra sucursal, de otra mesa o con ids mezclados. El verificador de tokens de Supabase se reemplazó (se prueban los permisos, no la firma) y las claves de servicios externos se reemplazaron por falsas.
2. **Dos revisores** leyeron el código: uno el backend y otro las apps web.
3. Los hallazgos principales se **confirmaron en ejecución** con una segunda prueba.

Columna **Verificación**: **Ejecución** (reproducido), **Código** (releído por mí), **Reportado** (solo el revisor).

## Lo que salió bien

- **Entre locales no hay filtraciones**, salvo el catálogo de clasificaciones (B-45). Las 33 mezclas de "recurso propio + id ajeno" (categoría, comanda, ingrediente, mesa, mozo, caja, pregunta, línea de pedido) se rechazaron todas.
- El personal de una sucursal no entra a otra. ROOT no ve datos de los locales. Una cuenta sin membresías no entra a nada.
- Un comensal no accede a otra mesa. Con la mesa cerrada no puede pedir, llamar ni pagar.
- Las respuestas públicas no traen tokens de Mercado Pago, mails, PIN ni QR.
- La verificación de tokens, la matriz de invitaciones, la validación de campos y las redirecciones (`?redirect=`, `?volver=`) están bien.

## Resumen

| ID | Hallazgo | Gravedad | Verificación |
|---|---|---|---|
| B-42 | Cualquiera, sin cuenta, deja sin ingreso por PIN a un restaurante | Media-alta | Ejecución |
| B-43 | Cualquiera, sin cuenta, puede agotar la memoria del backend con el contador de PIN | Alta | Ejecución |
| B-44 | Un corte de red al vencer el token saca a la persona de la app (cocina, mozo) | Media-alta | Ejecución (la librería) y código |
| B-45 | El dueño o gerente de cualquier local renombra una clasificación y cambia la carta de todos | Media-alta | Ejecución |
| B-46 | `POST /sessions/open` no tiene límite: cada llamada crea un cliente y un participante | Media | Ejecución |
| B-47 | Un mozo puede registrar un cobro con el nombre de otra persona | Media | Ejecución |
| B-48 | Una cuenta ROOT que además es dueña o gerente no llega a su consola | Media | Código |
| B-49 | La sesión de producción la puede leer código de la landing, que se publica desde cualquier rama | Media | Documentación |
| B-50 | A quien le quitan el acceso con la app abierta le quedan las pantallas, con errores sueltos | Media-baja | Código |
| B-51 a B-60 | Menores | Baja | Ver abajo |

## Hallazgos principales

### B-42 · El PIN de un restaurante se puede bloquear desde afuera
- **Dónde:** `sessions.service.ts` (`LIMITE_PIN`, `resolveMesaContandoFallosDePin`).
- **Reproducido:** diez PIN incorrectos de un anónimo; el comensal con el PIN **correcto** recibe 429 "Probá de nuevo en 15 minutos". Los ids de los restaurantes son públicos (Discovery). Repitiéndolo cada 15 minutos, el PIN queda caído siempre. El QR sigue andando.
- Con el código de sesión pasa lo mismo en una mesa en modo seguro (5 intentos), para quien ya tiene el QR o el PIN.
- **Arreglo propuesto:** contar por restaurante **e IP**, con un tope general más alto por restaurante.

### B-43 · Memoria sin tope con un `restauranteId` inventado
- **Dónde:** `common/limite-intentos.ts` y `dto/open-session.dto.ts` (`restauranteId` es cualquier texto, sin largo máximo).
- **Reproducido:** 200 pedidos con un id de 90 KB guardaron 200 claves nuevas por 10 minutos (57 MB más de memoria). Unos 10.000 pedidos son del orden de 1 GB: el backend se cae.
- **Arreglo propuesto:** validar el id (forma y largo), poner largos máximos a los demás campos, contar el fallo solo si el restaurante existe y limitar la cantidad de claves.

### B-44 · Sin red al vencer el token, la app se va al login
- **Dónde:** `packages/auth-client/src/revalidacion.ts` y `pedir()` en `web-staff` y `web-admin` (`services/api.ts`).
- **Reproducido:** con el token vencido y sin red, `getSession()` contesta "sin sesión" con un error de red (la sesión sigue guardada). El código solo mira que no haya sesión y manda a web-auth.
- **Impacto:** una tablet de cocina o el celular de un mozo, con wifi inestable, termina en la pantalla de error del navegador. Se pierde un pedido a medio tomar.
- **Arreglo propuesto:** si el error es de red, no hacer nada y reintentar.

### B-45 · El catálogo de clasificaciones es de todos
- **Dónde:** `clasificaciones.service.ts`. Estaba anotado como deuda de la entrega 4.3.
- **Reproducido:** el gerente de un local renombra "Sin TACC" y **la carta de otra marca muestra el nombre nuevo**. Son etiquetas de dieta: un cambio así puede confundir a alguien con una alergia.
- **Hay que decidir:** (a) solo ROOT administra el catálogo; (b) un local puede crear, y solo renombrar o borrar las que no usa ningún otro (recomendada: poco cambio, sin migración); (c) un catálogo por restaurante (migración).

### B-46 · Abrir mesa sin límite
- **Reproducido:** 100 llamadas con el mismo QR crearon 100 clientes "Invitado" y 100 participantes en la mesa. El QR no vence, así que sirve desde cualquier lado.
- **Arreglo propuesto:** límite por IP (ya hay una librería instalada para el asistente) y reusar el cliente si llega un token de esa mesa.

### B-47 · El nombre de quién cobró se puede inventar
- **Dónde:** `dto/registrar-cobro.dto.ts` y `sessions.service.ts` (`cobradoPorNombre`).
- **Reproducido:** el mozo manda `cobradoPorNombre: "Otra Persona"`; el cobro queda a su cuenta, pero **el historial muestra "Otra Persona"** y no su nombre. web-staff ya no manda ese campo.
- **Arreglo propuesto:** ignorarlo y sacar el nombre de la cuenta; largo máximo para `referenciaExterna`.

### B-48 · ROOT con otro rol no entra a la consola
- **Dónde:** `web-auth/src/lib/destinos.ts` (la opción ROOT va a `/admin`) y `web-admin/src/App.tsx` (`AdminRedirect` manda al panel del dueño). Ninguna pantalla tiene un link a `/root`.
- **Arreglo propuesto:** que la opción vaya a `/root`.

### B-49 · La cookie de producción llega a la landing y a staging
- La sesión es una cookie de `.menyu-app.com` que el JavaScript puede leer (riesgo aceptado). Lo que no estaba anotado: alcanza a la landing, que Cloudflare **publica en producción desde cualquier rama que se suba**, y a las apps de staging. Hace falta acceso de escritura al repo.
- **Hay que decidir:** limitar Workers Builds a `main` (configuración en Cloudflare) o documentarlo.

### B-50 · El acceso quitado no se nota hasta recargar
- `RequireAuth` pide el perfil una sola vez. Las acciones dan 403 sin explicación ni salida.
- **Arreglo propuesto:** volver a pedir `/auth/me` en la revisión periódica o ante un 403.

## Menores

| ID | Qué | Verificación |
|---|---|---|
| B-51 | Invitar con un nombre que trae un carácter nulo: sale el mail, responde 500 y la persona queda sin acceso | Ejecución |
| B-52 | Un gerente puede poner como imagen de un plato una URL de afuera (`http://…`); la cargan los celulares de los comensales | Ejecución |
| B-53 | Comensales: se acepta un "creado por" que no existe, se puede etiquetar con la mesa ya cerrada y probar el PIN de la mesa sin límite en "recuperar nombre". (Borrar al creado por otro es B-24, ya decidido) | Ejecución |
| B-54 | `GET /clasificaciones` sin `restauranteId` responde 500 | Ejecución |
| B-55 | Un cliente que recupera la contraseña termina en "Tu cuenta no tiene acceso" (falta `redirectTo`) | Código |
| B-56 | "Atrás" hasta `/elegir` muestra los lugares y roles de la persona que cerró sesión | Código |
| B-57 | Ninguna app impide que otro sitio la cargue en un iframe | Código |
| B-58 | web-admin usa el restaurante guardado en el navegador (quizá de otra persona) antes de cargar el contexto: 403 al entrar | Reportado |
| B-59 | La pantalla de error de ingreso no ofrece cerrar sesión; web-staff parpadea "sin restaurante" al cargar | Reportado |
| B-60 | Los e2e locales cargan las claves de Supabase de **staging** del `.env`: un test que invite o suba una imagen escribiría ahí | Código |

## Ya anotado antes y todavía abierto

- **Un gerente todavía puede conectar Mercado Pago** en `main` (comprobado). El arreglo está en `feat/mp-pantalla-conexion`, sin mergear.
- **CORS acepta cualquier `http://localhost` en todos los ambientes** y los patrones no se anclan (revisión de auth del 2026-10-27).
- **B-16:** un mozo puede confirmar efectivo por la ruta vieja `POST /payments/confirmar-efectivo`.
- **Para Coty y Lautaro:** si faltara `JWT_SECRET` en un ambiente, la clave del `state` de Mercado Pago sería predecible. Conviene validar las variables al arrancar.

## Duda de diseño

- Al quitarle el acceso a un mozo no cambian el PIN ni el QR de las mesas, que podía ver. En modo abierto puede seguir sumándose desde afuera.

## No se probó

- La firma de los tokens de Supabase en ejecución (revisada leyendo), nada en un navegador, la configuración de Supabase, Railway, Vercel y Cloudflare, y el módulo de pagos.
