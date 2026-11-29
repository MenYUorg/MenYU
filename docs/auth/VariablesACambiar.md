# Variables a cambiar: dominios propios (menyu-app.com)

Checklist para pasar las apps a `*.menyu-app.com` (Fase 0 de `docs/auth/specs/auth.md`, sección Dominios) sin dejar de servir los dominios viejos. Acá solo hay nombres de variables y URLs públicas, ningún secreto.

| App | Producción | Staging | Dominio viejo (sigue activo) |
|---|---|---|---|
| web-cliente | `mesa.menyu-app.com` | `mesa.staging.menyu-app.com` | `menyu-cliente.vercel.app` / `menyu-cliente-staging.vercel.app` |
| web-admin | `admin.menyu-app.com` | `admin.staging.menyu-app.com` | `menyu-admin.vercel.app` / `menyu-admin-staging.vercel.app` |
| web-staff | `staff.menyu-app.com` | `staff.staging.menyu-app.com` | `menyu-staff.vercel.app` / `menyu-staff-staging.vercel.app` |
| API | `api.menyu-app.com` | `api.staging.menyu-app.com` | `menyu-backend-production.up.railway.app` / `menyu-backend-staging.up.railway.app` |
| web-auth (Fase 3) | `auth.menyu-app.com` | `auth.staging.menyu-app.com` | — |

Estado al 2026-10-20: los 6 dominios de Vercel responden y apuntan a sus proyectos. `api.staging.menyu-app.com` y `api.menyu-app.com` responden (producción volvió con v1.0.6 después del incidente P3009, ver la spec). El `CORS_ORIGINS` de producción ya acepta los dominios nuevos y los viejos. El DNS está en Cloudflare, sin proxy: dejarlo así (con proxy, el certificado de Cloudflare no cubre los subdominios de dos niveles como `admin.staging.menyu-app.com`). **Las excepciones son la raíz `menyu-app.com` y `www`**, las dos del 2026-11-06: la raíz sirve la landing como *custom domain* de un Worker, y `www` es un `AAAA 100::` (la dirección de descarte, sin nada detrás) que existe solo para que corra la Redirect Rule que manda 301 a la raíz. Las dos van proxeadas por fuerza y no hay que "arreglarlas": son dominios de un solo nivel, así que el certificado las cubre.

## Reglas

- **El servicio de producción de Railway no tiene que estar conectado a GitHub** (*Settings → Source*: desconectado desde el 2026-10-20). Si lo está, un cambio de variables construye y publica el último commit de `main`: así empezó el incidente del 2026-10-20. Desconectado, el cambio redespliega lo último que subió `deploy-production.yml`.
- **No borrar los dominios viejos** (`*.vercel.app`, `*.up.railway.app`): los QR impresos llevan a `menyu-cliente.vercel.app`, y las preferencias de Mercado Pago ya creadas notifican a la URL vieja de la API.
- **Las `VITE_*` se fijan en el build.** Cambiarlas en Vercel no alcanza: hay que volver a desplegar. Los proyectos `*-staging` se reconstruyen con cada merge a `main` que toque la app o un paquete del que depende (`scripts/vercel/ignorar-build.sh`; un merge solo de `docs/` no los reconstruye), o con *Redeploy* en Vercel; los de producción, solo con un tag `vX.Y.Z`. En el *Redeploy* de un cambio de variables, destildar "Use project's Ignore Build Step" (y "Use existing Build Cache"): el commit es el mismo del deploy anterior, así que turbo-ignore no ve cambios.
- **En Railway, cada cambio de variables redespliega el servicio**, y el contenedor corre `prisma migrate deploy` al arrancar. Juntar los cambios de cada paso y desplegar una sola vez.
- **Producción, con el código de dominios ya desplegado**: el próximo tag (`v1.0.7`), que incluye la rama `fix/dominios-propios`. v1.0.6 (el de la recuperación) no la incluye.

## Orden

**Staging:** 1. Mercado Pago (redirect URL de staging) → 2. Railway staging → 3. Vercel (proyectos `*-staging` y entorno Preview de los de producción) → 4. volver a desplegar → 5. probar.

**Producción:** 1. ~~Railway `CORS_ORIGINS`~~ (hecho el 2026-10-20) → 2. Mercado Pago (redirect URL de producción) → 3. Vercel, entorno Production → 4. tag `v1.0.7` → 5. Railway: `BASE_URL`, `FRONTEND_URL`, `FRONTEND_ADMIN_URL` y `QR_BASE_URL`, todas juntas → 6. GitHub `PROD_WEB_*_URL`.

`CORS_ORIGINS` va primero porque los frontends con `VITE_API_URL` nueva (paso 4) llaman a la API desde los dominios nuevos; el resto de las variables de Railway arma URLs hacia esos dominios y va después, en un solo cambio.

## 1. Mercado Pago

`BASE_URL` arma dos URLs a la vez: el `redirect_uri` del OAuth con el que cada restaurante conecta su cuenta (`<BASE_URL>/payments/mercadopago/oauth/callback`) y el webhook de cada pago (`notification_url`). Mercado Pago rechaza un `redirect_uri` que no esté registrado en la app, así que **la URL nueva se registra antes de cambiar `BASE_URL`**.

1. **¿Staging y producción usan la misma app?** En Railway, comparar `MP_CLIENT_ID` del servicio de staging con el de producción (sin copiarlo a ningún lado). Si es el mismo valor, es la misma app.
2. En el panel de Mercado Pago Developers → la app → URLs de redireccionamiento, **agregar** (sin borrar la actual):
   - Staging: `https://api.staging.menyu-app.com/api/payments/mercadopago/oauth/callback`
   - Producción: `https://api.menyu-app.com/api/payments/mercadopago/oauth/callback`
3. Si el panel acepta **una sola** URL y la app es la misma para los dos ambientes, solo uno de los dos puede conectar cuentas a la vez (ya pasa hoy). En ese caso, registrar la de producción y cambiar el `BASE_URL` de producción en el mismo momento.
4. El webhook no se configura en el panel (va en cada preferencia). Si además hay una URL cargada en la sección de Webhooks del panel, actualizarla igual.

**Verificar:** se conecta desde web-admin, en **Configuración → Mercado Pago** (`/admin/mercado-pago`; el estado lo ven OWNER y GERENTE, pero conectar y reconectar es solo del OWNER, porque define a qué cuenta va la plata), con el botón Conectar o Reconectar: abrir web-admin desde el dominio del ambiente (`admin.staging.menyu-app.com`, no el viejo de Vercel, que no comparte la sesión), y autorizar con la sesión de la cuenta de Mercado Pago que se conecta. El callback vuelve a `<FRONTEND_ADMIN_URL>/admin/mercado-pago?mp=conectado`; si el vendedor cancela o falla, a `?mp=error&motivo=cancelado|fallo`. La pantalla muestra el estado (`GET /payments/mercadopago/oauth/estado?restauranteId=<id>`: conectado, cuándo vence, si se desconectó). También se confirma en la base: `restaurante.mp_user_id` no nulo y `mp_token_expires_at` futuro.

## 2. Railway: servicio del backend

| Variable | Staging | Producción | Notas |
|---|---|---|---|
| `CORS_ORIGINS` | `https://menyu-cliente-staging.vercel.app,https://menyu-admin-staging.vercel.app,https://menyu-staff-staging.vercel.app,https://mesa.staging.menyu-app.com,https://admin.staging.menyu-app.com,https://staff.staging.menyu-app.com` | `https://menyu-cliente.vercel.app,https://menyu-admin.vercel.app,https://menyu-staff.vercel.app,https://mesa.menyu-app.com,https://admin.menyu-app.com,https://staff.menyu-app.com` | Valor actual: ver en el panel. En staging ya acepta los dominios nuevos (comprobado el 2026-10-20): confirmar que estén los 6. Sin barra final. En la Fase 3 se suma `https://auth.staging.menyu-app.com` (staging) y `https://auth.menyu-app.com` (producción): sin eso, web-auth no puede llamar a `/auth/me`. Cambiar una variable redespliega el servicio y corre las migraciones: en producción, hacerlo junto con el release que lleve web-auth |
| `CORS_ORIGIN_PATTERNS` | sin cambios | sin cambios | Cubre los previews de Vercel (`men-yu-s-projects.vercel.app`) |
| `BASE_URL` | `https://api.staging.menyu-app.com/api` | `https://api.menyu-app.com/api` | **Después** de registrar la redirect URL en Mercado Pago (sección 1) |
| `FRONTEND_URL` | `https://mesa.staging.menyu-app.com` | `https://mesa.menyu-app.com` | Respaldo de las `back_urls` del pago cuando no llega un `Origin` válido |
| `FRONTEND_ADMIN_URL` | `https://admin.staging.menyu-app.com` | `https://admin.menyu-app.com` | A dónde vuelve el panel después de conectar Mercado Pago. Tiene un solo valor: quien conecte desde `menyu-admin.vercel.app` vuelve a `admin.menyu-app.com`, donde no tiene sesión (los tokens viven en el localStorage de cada dominio) y pasa por el login sin ver el aviso de conectado. La conexión sí queda guardada |
| `QR_BASE_URL` | `https://mesa.staging.menyu-app.com` | `https://mesa.menyu-app.com` | En producción hoy no está definida y vale `https://menyu-cliente.vercel.app`. Sin barra final y nunca vacía. Solo cambia los QR que se descarguen de ahí en más |

Las demás variables (`DATABASE_URL`, `SUPABASE_*`, `MP_*`, `JWT_SECRET`) no dependen del dominio. La Fase 2 tampoco suma ninguna: el JWKS sale de `SUPABASE_URL`.

**Verificar:**
```bash
curl -s https://api.staging.menyu-app.com/health
curl -s -o /dev/null -D - -H "Origin: https://mesa.staging.menyu-app.com" https://api.staging.menyu-app.com/api/discovery | grep -i access-control-allow-origin
```
Y descargar el QR de una mesa en web-admin: el link tiene que empezar con `QR_BASE_URL`.

## 3. Vercel

### Proyectos de producción: `menyu-cliente`, `menyu-admin`, `menyu-staff`

El entorno **Preview** de estos proyectos es el que usan los previews que `deploy-staging.yml` despliega en cada merge a `main`, y el smoke de staging lee de ahí la `VITE_API_URL` de `menyu-cliente`. Mismos valores en los tres proyectos.

| Variable       | Entorno    | Valor actual                                                                         | Valor nuevo                             | Cuándo             |
| -------------- | ---------- | ------------------------------------------------------------------------------------ | --------------------------------------- | ------------------ |
| `VITE_API_URL` | Preview    | ver en el panel                                                                      | `https://api.staging.menyu-app.com/api` | Con staging        |
| `VITE_WS_URL`  | Preview    | ver en el panel                                                                      | `https://api.staging.menyu-app.com`     | Con staging        |
| `VITE_API_URL` | Production | `https://menyu-backend-production.up.railway.app/api` (visto en el bundle publicado) | `https://api.menyu-app.com/api`         | Producción, paso 3 |
| `VITE_WS_URL`  | Production | ver en el panel                                                                      | `https://api.menyu-app.com`             | Producción, paso 3 |

### Proyectos de staging: `menyu-cliente-staging`, `menyu-admin-staging`, `menyu-staff-staging`

Su entorno **Production** es staging. Mismos valores en los tres.

| Variable | Valor actual | Valor nuevo |
|---|---|---|
| `VITE_API_URL` | `https://menyu-backend-staging.up.railway.app/api` (visto en el bundle publicado) | `https://api.staging.menyu-app.com/api` |
| `VITE_WS_URL` | ver en el panel | `https://api.staging.menyu-app.com` |

`VITE_WS_URL` es opcional desde que el socket se deduce bien de `VITE_API_URL` (`urlDelSocket`, en `@menyu/ui/socket`), pero definirla deja explícito a dónde se conecta.

**Verificar:** en la pestaña Network del navegador, en `mesa.staging.menyu-app.com`, las llamadas van a `api.staging.menyu-app.com/api/...` y el websocket a `wss://api.staging.menyu-app.com/ws`.

### Fase 3: `menyu-auth` y `menyu-auth-staging` (en producción desde v1.1.0)

**Antes del primer deploy (staging con el merge, producción con el tag):**

1. **Data API de Supabase cerrada en ese proyecto** (hecho en los dos el 2026-10-20). web-auth lleva la publishable key en un bundle público. Si la Data API (PostgREST) está activa sin RLS, cualquiera puede leer con esa key `mozo` y `cliente` (con sus emails y teléfonos) y `restaurante` (con los tokens de Mercado Pago); hasta la Fase 5 también la tabla `admin` y las contraseñas, que ya no existen. En *Project Settings → Data API*, desactivarla, o habilitar RLS en todas las tablas de `public`. Verificar con `curl "$SUPABASE_URL/rest/v1/cliente?select=id&limit=1" -H "apikey: <publishable key>"` (también `restaurante` y `usuario`): no puede devolver filas. Con la Data API cerrada, staging responde 503 `PGRST002` en todas las tablas, sin filas.
2. Los proyectos de Vercel, sus dominios, el secret `VERCEL_PROJECT_ID_AUTH` y la variable `PROD_WEB_AUTH_URL` (sección 4). Sin el secret, `deploy-staging.yml` y `deploy-production.yml` cortan al empezar.
3. Las plantillas de mail (abajo) y `CORS_ORIGINS` en Railway (sección 2).

| Variable | Staging | Producción |
|---|---|---|
| `VITE_API_URL` | `https://api.staging.menyu-app.com/api` | `https://api.menyu-app.com/api` |
| `VITE_SUPABASE_URL` | la del Supabase de staging | la del Supabase de producción |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | la de staging | la de producción |
| `VITE_AUTH_COOKIE_DOMAIN` | `.staging.menyu-app.com` | `.menyu-app.com` |

Dominios: `auth.staging.menyu-app.com` en `menyu-auth-staging` y `auth.menyu-app.com` en `menyu-auth`, con su registro en Cloudflare.

`VITE_AUTH_COOKIE_DOMAIN` lo lee web-auth desde la entrega 4.1 de la Fase 4. Sin la variable, la sesión queda solo para `auth.<ambiente>` y las otras apps no la ven: comprobarla en `menyu-auth` y `menyu-auth-staging` antes del deploy. El entorno Preview de `menyu-auth` (el deploy que prueba el smoke de staging) puede quedar sin las de Supabase: el smoke solo pide la página.

#### Plantillas de mail de Supabase (staging y producción)

Los links de invitación y de "olvidé mi contraseña" llevan a web-auth con un `token_hash`, que la app canjea con `verifyOtp` recién cuando la persona guarda la contraseña. Así funcionan con el flujo PKCE (el que usa `@supabase/ssr` desde la Fase 4), desde cualquier navegador, y un escáner de mail que abra el link no lo gasta. La invitación no manda `redirectTo`: el link sale de la Site URL (`auth.<ambiente>`). Las rutas `/invitacion` y `/restablecer-contrasena` están en `apps/web-auth/src/App.tsx`: si cambian, cambiar también las plantillas.

En *Authentication → Emails → Templates* de cada proyecto, pegar como cuerpo (*Message body*) el HTML de `docs/auth/plantillas-mail/`:

| Plantilla | Asunto | Cuerpo |
|---|---|---|
| **Invite user** | `Te invitaron a MenYU` | `docs/auth/plantillas-mail/invite-user.html` |
| **Reset password** | `Creá una contraseña nueva para MenYU` | `docs/auth/plantillas-mail/reset-password.html` |
| **Confirm signup** (Fase 4b) | `Confirmá tu cuenta de MenYU` | `docs/auth/plantillas-mail/confirm-signup.html` |

**Verificar:** invitar a un mail propio (`POST /auth/invitaciones`) y que el link del mail abra `https://auth.<ambiente>/invitacion?token_hash=...` y pida la contraseña.

**Confirm signup** es el mail del registro de clientes (`/crear-cuenta`, Fase 4b). A diferencia de las otras dos, su link sale de `{{ .RedirectTo }}`, no de la Site URL: web-auth manda como `emailRedirectTo` su propia `https://auth.<ambiente>/confirmar-email?redirect=<web-cliente>`, y la plantilla le agrega `&token_hash=…&type=email`. Así la persona vuelve a la pantalla de web-cliente desde la que se registró y, en local, el link abre `auth.menyu.local` y no el web-auth desplegado. Supabase acepta ese `redirectTo` porque es el host de la Site URL (en local, por la Redirect URL `http://auth.menyu.local:5173/**` de la sección 6); si no lo aceptara, usaría la Site URL y el link quedaría roto. **Cargarla antes del deploy que lleve la Fase 4b (cargada en los dos proyectos el 2026-10-23). Es un requisito de seguridad, no solo de uso** (`docs/auth/specs/auth.md`, Notas de seguridad). El link por defecto de Supabase confirma la cuenta con un GET, así que alcanza con que un escáner de mail lo abra: quien registró el email de otra persona con su contraseña se queda con una cuenta confirmada, que después se vincula al `Cliente` de esa persona o se reutiliza si la invitan como personal. Con esta plantilla se confirma recién al tocar el botón de `/confirmar-email`. Además, sin ella el link vuelve con un `?code=` que `/confirmar-email` solo puede canjear en el navegador en el que se creó la cuenta; en otro, la persona tiene que ingresar a mano. Verificar: crear una cuenta desde `https://auth.<ambiente>/crear-cuenta` con un mail propio y que el link abra `https://auth.<ambiente>/confirmar-email?redirect=…&token_hash=…&type=email`.

### Fase 4: web-admin, web-staff y web-cliente

**Hay que cargarlas antes del merge del PR #416**: sin ellas, las apps desplegadas no encuentran la sesión. Las carga el equipo a mano en el panel de Vercel.

| Variable | Staging (`*-staging`) | Producción (entorno Production) |
|---|---|---|
| `VITE_SUPABASE_URL` | la del Supabase de staging | la del Supabase de producción |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | la de staging | la de producción |
| `VITE_AUTH_COOKIE_DOMAIN` | `.staging.menyu-app.com` | `.menyu-app.com` |
| `VITE_AUTH_URL` | `https://auth.staging.menyu-app.com` | `https://auth.menyu-app.com` |

**web-cliente, desde la Fase 4b, también lleva las cuatro.** En la Fase 4 llevaba solo `VITE_AUTH_URL`, para mandar a web-auth a quien es personal y escribe sus datos en `/auth` (entrega 4.7). Con la 4b lee la sesión opcional del cliente (`useSession`), así que necesita además `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` y `VITE_AUTH_COOKIE_DOMAIN`, con los mismos valores que web-admin y web-staff. **Cargarlas antes del deploy que lleve la Fase 4b.** Sin ellas web-cliente anda igual, pero sin cuentas: "Ingresar" y "Registrarme" van igual a web-auth (desde la Fase 5 la app no tiene login propio, y su `/auth` es un redirect a web-auth), pero al volver la app no ve la sesión, y el QR y el PIN entran como "Invitado". Si falta `VITE_AUTH_URL`, la app la deduce del dominio (`mesa.<ambiente>` → `auth.<ambiente>`), así que un olvido no la rompe; igual conviene definirla.

Checklist por proyecto:

| Proyecto de Vercel | Entorno | Variables |
|---|---|---|
| `menyu-admin-staging`, `menyu-staff-staging`, `menyu-cliente-staging` | Production (es staging) | las cuatro, con los valores de staging |
| `menyu-admin`, `menyu-staff`, `menyu-cliente` | Production | las cuatro, con los valores de producción |
| `menyu-admin`, `menyu-staff`, `menyu-cliente` | Preview | las cuatro, con los valores de **staging** |

En `menyu-cliente` y `menyu-cliente-staging` las tres de Supabase son de la Fase 4b; `VITE_AUTH_URL` ya estaba desde la 4.7. web-cliente también se sirve en los dominios viejos de Vercel (`menyu-cliente*.vercel.app`, por los QR impresos). Ahí el navegador rechaza la cookie de `.menyu-app.com`, así que no hay cuenta de Supabase: "Ingresar" y "Registrarme" llevan a web-auth, pero la sesión que se abre ahí no se ve en ese dominio, y la mesa se abre como "Invitado" (decisión 5 de la Fase 5 de `auth.md`).

El entorno Preview de los proyectos de producción corre en `*.vercel.app`, que está en la Public Suffix List: ahí no se puede poner la cookie de `.staging.menyu-app.com`, así que un preview no comparte sesión y rebota a `auth.staging`, que es donde se inicia. Es lo esperado (`auth.md`, Dominios): el SSO se prueba en staging y en `*.menyu.local`.

**Estado al 2026-10-25:** completas. El 2026-10-23 faltaba `VITE_SUPABASE_PUBLISHABLE_KEY` en Production de `menyu-admin` y `menyu-staff` y en todos los entornos de `menyu-cliente` y `menyu-cliente-staging`; el equipo la cargó el 2026-10-25. `menyu-cliente-staging` ya se volvió a desplegar con ella; los proyectos de producción la toman con el tag.

**Verificar después del deploy:** en `admin.staging.menyu-app.com`, que el bundle apunte al Supabase de staging y que, sin sesión, mande a `auth.staging.menyu-app.com` con su `redirect`.

## 4. GitHub (Settings → Secrets and variables → Actions)

| Tipo | Nombre | Valor actual | Valor nuevo | Cuándo |
|---|---|---|---|---|
| Variable | `PROD_WEB_CLIENTE_URL` | `https://menyu-cliente.vercel.app` | `https://mesa.menyu-app.com` | Producción, paso 6: el smoke pasa a probar el dominio nuevo |
| Variable | `PROD_WEB_ADMIN_URL` | `https://menyu-admin.vercel.app` | `https://admin.menyu-app.com` | Ídem |
| Variable | `PROD_WEB_STAFF_URL` | `https://menyu-staff.vercel.app` | `https://staff.menyu-app.com` | Ídem |
| Variable | `PROD_WEB_AUTH_URL` | — | `https://auth.menyu-app.com` | Fase 3 |
| Secret | `VERCEL_PROJECT_ID_AUTH` | — | el ID del proyecto `menyu-auth` | Fase 3 |

Los secrets de Railway y Vercel que ya existen no cambian: los dominios no cambian ni los servicios ni los proyectos.

## 5. Desarrollo local (`*.menyu.local`)

- Archivo hosts: `127.0.0.1 auth.menyu.local admin.menyu.local staff.menyu.local mesa.menyu.local api.menyu.local`.
- `.env` del backend: sumar a `CORS_ORIGIN_PATTERNS` (separado por coma de los que ya tenga) el patrón `^http://(auth|admin|staff|mesa)\.menyu\.local(:[0-9]+)?$`.
- Los `vite.config.ts` ya aceptan `*.menyu.local`. Cada app sigue en su puerto: `http://auth.menyu.local:5173`, `http://admin.menyu.local:5174`, `http://staff.menyu.local:5175`, `http://mesa.menyu.local:5176`.
- web-auth: copiar `apps/web-auth/.env.example` a `apps/web-auth/.env.local` (git lo ignora) con la URL y la publishable key del Supabase de staging. El servidor de Vite reenvía `/api` a `BACKEND_URL` (por defecto `http://localhost:3000`). Para iniciar sesión con los usuarios de staging, `/auth/me` tiene que encontrarlos en la base de staging: `BACKEND_URL=https://api.staging.menyu-app.com pnpm --filter @menyu/web-auth dev`. Como la llamada sale del servidor de Vite, no hace falta tocar el CORS de staging.
- Sin archivo hosts, Chrome resuelve los `*.menyu.local` si se abre con `--host-resolver-rules="MAP *.menyu.local 127.0.0.1"` (así se abre en las pruebas con playwright-cli). Con este mapeo Vite tiene que escuchar en IPv4: `--host 127.0.0.1`.
- Login con Google en local: web-auth en el puerto 5173 (la Redirect URL de staging es la de ese puerto, sección 6). Por `http://` el navegador no da WebCrypto, así que el PKCE usa `plain` en vez de `S256`; en staging y producción, con `https`, es `S256`.

## 6. Login con Google (Fase 3b)

Google vuelve a `https://auth.<ambiente>/google?redirect=…` (`apps/web-auth/src/flujo/useIngresoConGoogle.ts`). Supabase acepta sin más cualquier URL con el mismo esquema, host y puerto que la Site URL (`IsRedirectURLValid` de GoTrue). Como la Site URL ya es `https://auth.<ambiente>` (Fase 0), staging y producción no necesitan una entrada en las Redirect URLs. Desarrollo sí, porque es otro host: si falta, Supabase vuelve a la Site URL de staging y no a la máquina local.

| Dónde | Staging | Producción |
|---|---|---|
| Supabase → *Authentication → URL Configuration* | Site URL `https://auth.staging.menyu-app.com` (Fase 0). Redirect URLs: `http://auth.menyu.local:5173/**`, para desarrollo (termina en `/**` porque la URL lleva query; agregada el 2026-10-21) | Site URL `https://auth.menyu-app.com` (Fase 0) |
| Supabase → *Authentication → Sign In / Providers → Google* | Activo (Fase 0), con el client ID y el secret del cliente OAuth | Ídem |
| Google Cloud → *APIs y servicios → Credenciales* → el cliente OAuth | URI de redireccionamiento autorizado: `https://<ref de staging>.supabase.co/auth/v1/callback` (Fase 0) | `https://<ref de producción>.supabase.co/auth/v1/callback` (Fase 0) |
| Google Cloud → *Pantalla de consentimiento de OAuth* (una sola para los dos ambientes) | Publicada (*In production*) el 2026-10-21 | Ídem. Con `openid`, `email` y `profile` no hace falta la verificación de Google. Google visita la página principal y la política de privacidad: tienen que seguir respondiendo |
| Google Cloud → *Branding* (uno solo para los dos ambientes) | — | Página principal `https://mesa.menyu-app.com`, política de privacidad `https://auth.menyu-app.com/privacidad` y dominios autorizados `menyu-app.com` y el `<ref>.supabase.co` de cada proyecto |

La pantalla de Google muestra `<ref>.supabase.co` como destino. Cambiarlo requiere un dominio propio para Supabase (add-on pago): fuera de alcance.

**Verificar:** en `auth.<ambiente>/?redirect=https://admin.<ambiente>/admin`, "Continuar con Google" con una cuenta invitada: tiene que pasar por `/google` y terminar en `admin.<ambiente>/admin`. En local, si después de Google se termina en `auth.staging…` y no en `auth.menyu.local:5173/google`, falta la Redirect URL de desarrollo.
