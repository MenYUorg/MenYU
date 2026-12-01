# MenYu — Contexto del Proyecto

Plataforma gastronómica para gestión de restaurantes. Los clientes escanean un QR **desde dentro de la app** (no URL) para abrir una sesión de mesa, ver el menú, hacer pedidos con modificaciones de ingredientes, llamar al mozo y pagar — todo desde su dispositivo.

Equipo: De Marcos, Ojeda, Strumia Carrara (ODS390-2026). Stack sin experiencia previa, ~10-20h/semana por persona.

---

## Stack

| Capa | Tecnología |
|---|---|
| Backend | Node.js + TypeScript + NestJS + Prisma ORM |
| Base de datos | PostgreSQL via Supabase |
| Tiempo real | Socket.io |
| Panel web admin | React + Vite + TailwindCSS · apps/web-admin |
| Panel web staff | React + Vite + TailwindCSS · apps/web-staff (cocina + mozo web) |
| App web cliente | React + Vite + TailwindCSS · apps/web-cliente |
| Login central | React + Vite + TailwindCSS · apps/web-auth (Supabase Auth) |
| Infra frontend | Vercel (un proyecto por app, más uno de staging por app) |
| Estado global | Zustand |
| Monorepo | Turborepo + pnpm workspaces |
| Tipos compartidos | `@menyu/types` |
| Pagos | Mercado Pago (detrás de interfaz `PaymentProvider`) |
| Infra | Railway (backend) + Supabase (DB) + Vercel (frontends web) |
| Recomendaciones (v2.0) | Python + FastAPI + pandas/numpy + OpenAI API |

---

## Estructura de carpetas

```
MenYu/
├── apps/
│   ├── backend/          → @menyu/api          (NestJS + Prisma)
│   ├── web-cliente/      → @menyu/web-cliente  (React + Vite · menú del comensal)
│   ├── web-staff/        → @menyu/web-staff    (React + Vite · cocina + mozo web)
│   ├── web-admin/        → @menyu/web-admin    (React + Vite · panel administrador)
│   └── web-auth/         → @menyu/web-auth     (React + Vite · login central con Supabase)
├── packages/
│   ├── types/            → @menyu/types    (tipos TS compartidos)
│   ├── ui/               → @menyu/ui       (componentes React compartidos y tokens de marca: @menyu/ui/tailwind-preset)
│   ├── auth-client/      → @menyu/auth-client (sesión de Supabase en cookie de dominio compartido, RequireAuth, logout)
│   └── config/           → @menyu/config   (ESLint + TS configs base)
├── landing/              → la landing de menyu-app.com (HTML estático, sin build; fuera del monorepo)
│   ├── wrangler.jsonc    (config del Worker de Cloudflare que la sirve)
│   └── menyu-landing/    (el sitio: index.html, styles.css, main.js, fonts/, img/)
├── turbo.json
├── package.json
├── pnpm-workspace.yaml
└── .env.example
```

### Interior de `apps/backend/`

```
apps/backend/
├── prisma/
│   ├── schema.prisma
│   ├── migrations/
│   └── seed.ts
├── scripts/              (cuentas-root.ts, e2e-local.mjs, fix-removibles.ts)
└── src/
    ├── main.ts
    ├── app.module.ts
    ├── auth/             (GET /auth/me; guards/, decorators/, supabase/ con AccesoService, invitaciones/, roles-del-personal.ts)
    ├── personal/         (Personal: GET y DELETE /restaurantes/:restauranteId/personal)
    ├── root/             (consola de ROOT: marcas/, restaurantes/, duenos/, roots/, historial/ — solo ROOT; el historial es de solo agregar)
    ├── marca/            (module, controller, service; marca.public.controller.ts es público)
    ├── restaurante/      (module, controller, service)
    ├── mesas/            (module, controller, service)
    ├── mozos/            (module, controller, service — el perfil operativo)
    ├── menu/             (module, controller, service — la carta pública)
    ├── categorias/, items/, ingredientes/, clasificaciones/   (la carta en el panel: module, controller, service)
    ├── informacion-local/, preguntas-frecuentes/   (datos del local para el asistente, en /restaurantes/:restauranteId/…)
    ├── asistente/        (el chat: controller, AsistenteService, ContextoService, ProveedorService, RegistroAsistenteService, LimitePorIpService; modelo.ts es el único que conoce al proveedor)
    ├── discovery/        (module, controller, service, dto/ — público, sin guards)
    ├── sessions/         (module, controller, service)
    ├── comensales/       (module, controllers, service, division.service.ts)
    ├── orders/           (module, controller, service — los pedidos del comensal)
    ├── pedidos/          (module, controller, service — estado, edición y auditoría del personal)
    ├── waiter-calls/     (module, controller, service)
    ├── payments/
    │   ├── payments.module.ts
    │   ├── payments.controller.ts
    │   ├── payments.service.ts
    │   ├── mercado-pago-oauth.controller.ts, mercado-pago-oauth.service.ts
    │   └── providers/    (payment-provider.interface.ts, mercado-pago.provider.ts)
    ├── reportes/         (module, controller, service)
    ├── gateway/          (menyu.gateway.ts — el Socket.io de todos los módulos)
    ├── storage/          (Supabase Storage: logos e imágenes)
    ├── health/           (GET /health, sin prefijo /api)
    ├── prisma/           (PrismaModule, PrismaService)
    ├── common/           (atribucion-del-cobro.ts, restaurante-disponible.ts y otras utilidades)
    └── test/             (helpers de los specs: acceso-de-test.ts, app-endpoints.ts…)
```

### Interior de `packages/types/`

```
packages/types/src/
├── index.ts
├── auth.types.ts
├── permisos.ts           (ROLES_QUE_PUEDE_INVITAR; también como @menyu/types/permisos)
├── session.types.ts
├── menu.types.ts
├── asistente.types.ts    (enums del plato, InformacionLocal y PreguntaFrecuente del asistente de mesa; el body y los errores de su endpoint)
├── cart.types.ts
├── order.types.ts
├── payment.types.ts
├── waiter.types.ts
├── discovery.types.ts
├── root.types.ts
├── historial.types.ts
├── socket/               (events.ts — eventos Socket.io tipados)
└── api/                  (requests.ts, responses.ts — DTOs compartidos)
```

### Roles de administración (el enum `Rol` de `Membresia`, más `Usuario.esRoot`)
| Rol | Descripción |
|---|---|
| `ROOT` | Administración general del sistema MenYu: crea, edita y da de baja marcas y restaurantes, invita por mail a los OWNER (a su marca) y a otras cuentas ROOT, y les quita la membresía a los OWNER. Es `Usuario.esRoot`, no una membresía. Las cuentas ROOT no se borran desde la app: la primera de cada entorno se crea a mano (`docs/auth/usuarios-prueba-staging.md`) y `apps/backend/scripts/cuentas-root.ts` hace ROOT a un `Usuario` que ya existe. Todo lo que hace queda en un historial que nadie puede editar ni borrar y que ven todos los ROOT. **No** crea GERENTE (los crea el OWNER), **no** decide sobre marcas ni restaurantes (menú, precios, descuentos, mesas, pedidos, logo, dirección…) y **no** accede a sus datos privados. No es un bypass. Su consola (`/root` en web-admin) está en `docs/plan-consola-root.md` |
| `OWNER` | Dueño de una marca — acceso a toda su marca y sus restaurantes. Lo invita ROOT (una `Membresia` OWNER por marca) |
| `GERENTE` | Gerente de restaurantes específicos (una `Membresia` por restaurante). Lo invita el OWNER desde Personal |

Quién invita a quién y quién le quita el acceso a quién está en una sola tabla, `ROLES_QUE_PUEDE_INVITAR` de `@menyu/types` (`permisos.ts`): la ofrece web-admin y la decide el backend con `auth/invitaciones/puede-invitar.ts`, cuyo spec comprueba que las dos digan lo mismo.

### Tipos de usuario adicionales (tablas separadas, NO son roles de `Membresia`)
| Tipo | Tabla | App |
|---|---|---|
| Mozo y jefe de salón | `mozo` (perfil operativo del restaurante de quien tiene la membresía `MOZO` o `JEFE_SALON`, sin login propio: la sesión la da su `Usuario` de Supabase) | apps/web-staff |
| Cocina | — (no hay tabla; es el rol `COCINA` de `Membresia`) | apps/web-staff |
| Cliente/Comensal | `cliente` (con `supabaseUserId` si tiene cuenta, que es opcional) | apps/web-cliente |

### Guards NestJS
- Las rutas del personal usan el token de Supabase (ver "Autenticación con Supabase"): `@RequiereRol`/`@RequiereRolEn` o `@Personal()` más `AccesoService` en el service. Los grupos de roles de la matriz por ruta están en `apps/backend/src/auth/roles-del-personal.ts`.
- La consola de ROOT (`/root/*`) usa `@RequiereRoot()` a nivel de controller (desde la entrega 4.4). Donde también va `@UseGuards(CamposPermitidosGuard)`, `@RequiereRoot()` va debajo, para que los permisos corran antes que la validación de los campos
- ROOT no es un bypass: no figura en ningún rol ni chequeo de pertenencia y recibe 403 en las rutas de datos (`AccesoService` ignora `esRoot`). Sus rutas van en `/root/*`, con un `select` explícito en cada consulta
- El comensal no usa guards del personal — se autentica por sesión de mesa (`SessionAuthGuard`)

### Autenticación con Supabase (migración terminada)
Spec, decisiones y fases: `docs/auth/specs/auth.md` (una fase por sesión; al cerrar cada una, el subagente `revisor`). Hechas: Fase 1 (modelo de datos), Fase 2 (backend), Fase 3 (web-auth) y Fase 3b (Google y `/privacidad`), en staging y en producción desde v1.1.0, con la pantalla de consentimiento de Google publicada. La **Fase 4** (SSO en las apps) está completa: la 4.1 (`@menyu/auth-client` y web-auth sobre la cookie de dominio compartido), la 4.2 (base de permisos del backend), la 4.3 (los controllers del personal sobre Supabase, sin ROOT, los cobros de #356 y Personal), la 4.4 (el backend de la consola de ROOT sobre Supabase: dueños y cuentas ROOT por invitación, con su historial), la 4.5 (web-admin entero sobre la sesión de Supabase, con Personal y la consola de ROOT), la 4.6 (web-staff entero, con el selector por membresías y los cobros sin `mozoId`) y la 4.7 (web-cliente sin tokens para el personal, las mesas de un restaurante dado de baja solo con Mercado Pago, las variables de Vercel y la documentación). Está en `main` (PR #416, más el hotfix de Node 22 #428 y la documentación #429), verificada en staging el 2026-10-23 y en producción desde v1.3.0 (2026-10-25). La **Fase 4b** (cuenta de cliente: registro en web-auth, vuelta a web-cliente y la mesa a su nombre) está en `main` (PR #430), verificada en staging el 2026-10-25 y en producción desde v1.3.0. La **Fase 5** (limpieza) retiró el login propio: los endpoints `/auth/login|register|guest|refresh|logout`, las tablas `Admin`, `AdminRestaurante` y `RefreshToken`, los `passwordHash` de `Mozo` y `Cliente`, y la pantalla `/auth` de web-cliente. Está en `main` (PR #438), verificada en staging el 2026-10-27 y en producción desde v1.4.0 (2026-10-28). `JWT_SECRET` se queda: firma el token de sesión de mesa y el `state` del OAuth de Mercado Pago.
- Modelos nuevos: `Usuario` (`supabaseUserId`, `esRoot` para ROOT) y `Membresia` con el enum `Rol`: `OWNER` por marca; `GERENTE`, `JEFE_SALON`, `MOZO` y `COCINA` por restaurante (CHECK `membresia_ambito_check` en la migración). Además `Mozo.usuarioId` (null en los perfiles que quedaron del login anterior) y `Cliente.supabaseUserId`. `usuario` y `membresia` tienen RLS sin políticas.
- Backend (en `apps/backend/src/auth/`):
  - `SupabaseAuthGuard` verifica el access token de Supabase contra el JWKS de `SUPABASE_URL` y deja el `Usuario` en `request.usuario` (lo lee `@UsuarioActual()`).
  - `@RequiereRol(...)` suma `MembresiaGuard` y exige el rol en el restaurante de `:restauranteId` (la membresía OWNER de la marca cubre sus sucursales). `@RequiereRolEn({ param | query | body }, ...)` lo toma de otro lugar.
  - `@Personal()` solo autentica: en las rutas de un recurso (`/items/:id`) el service llama a `AccesoService.exigirRol` o `exigirOwnerDeMarca`. `@RequiereRoot()` suma `RootGuard` (`esRoot`), solo para `/root/*`.
  - Los permisos los decide `AccesoService`, que ignora `esRoot` y no cuenta las membresías de un restaurante o una marca dados de baja. `exigirMozo` da el `Mozo` activo de la cuenta (quien atiende, edita o cobra sale de ahí, nunca del body), y `exigirAlgunRol` es para lo que no es de un restaurante.
  - Los usan todas las rutas del personal y de la consola de ROOT; la matriz por ruta está en `docs/auth/specs/auth.md`. `src/auth/rutas-por-autenticacion.spec.ts` recorre el enrutador entero: cada ruta es pública (con su lista), de la sesión de mesa o de Supabase, ninguna mezcla dos sistemas, y las que solo autentican (`@Personal()`) tienen que estar en su lista.
  - Las invitaciones de ROOT (`POST /root/marcas/:id/duenos`, también `POST /auth/invitaciones` con una cuenta ROOT) quedan en el historial en la misma transacción que el `Usuario` y la `Membresia`; la llamada a Supabase va antes (decisión 22 de `docs/plan-consola-root.md`). `InvitacionesModule` exporta `InvitacionesService` (con `cuentaDeSupabase`) y el historial está en `HistorialRootModule`.
  - Ninguna respuesta del personal devuelve las columnas `mp_*`: `select` explícito (`RESTAURANTE_SELECT` y compañía), con un test de contrato en `prisma/includes-contract.spec.ts`, que también atajaría una columna de contraseña si alguna vez volviera.
  - Personal (`GET` y `DELETE /restaurantes/:restauranteId/personal`, en `src/personal/`) lista y quita el acceso; el alta es `POST /auth/invitaciones`. `/admins`, `/admin-restaurante`, `POST /mozos` y `DELETE /mozos/:id` ya no existen: un perfil de mozo no se borra desde la app.
  - Los cobros guardan la cuenta en `Pago.usuarioId` (`common/atribucion-del-cobro.ts`): un mozo cobra a su nombre, un OWNER o GERENTE puede atribuírselo a un mozo.
  - La cuenta de cliente (Fase 4b): `POST /sessions/open` sigue público y, si recibe un token de Supabase, `CuentaDeClienteService` (`auth/supabase/`) resuelve el `Cliente` por `supabaseUserId`, vincula uno del login anterior con el mismo email (sin distinguir mayúsculas) o crea uno. Nunca crea `Usuario` ni `Membresia`. Desde la Fase 5 `resolveClienteId` verifica solo con el JWKS (ES256 o RS256): cualquier otro token, incluido el del login anterior, entra como "Invitado".
  - Tests: `src/test/acceso-de-test.ts` tiene las cuentas (`CUENTAS`), el `MUNDO` y un `AccesoService` sin base que usan los specs de endpoints (`cuenta:` en `crearAppDeEndpoints`) y los de los services.
- web-auth (`apps/web-auth`, `auth.<ambiente>`, puerto 5173): login con email y contraseña o con Google, olvidé mi contraseña, aceptar invitación, selector y "sin acceso", y desde la Fase 4b el registro de clientes (`/crear-cuenta` y `/confirmar-email`).
  - "Continuar con Google" está en `/`, en `/invitacion` y en `/crear-cuenta`, y vuelve a `/google`, que muestra el error o sigue a `/`.
  - Una cuenta de Google sin invitación no da acceso: `/auth/me` responde 403. Lo mismo una cuenta de cliente: para Supabase son iguales. `/auth/me` no cambia; lo que las separa es el `redirect`: con uno a web-cliente (el registro siempre lo manda), el post-login vuelve ahí; sin él, `/sin-acceso`, que ofrece "Ir a MenYU".
  - `/crear-cuenta` hace `signUp` con el nombre en `user_metadata.nombre` y `emailRedirectTo` en `/confirmar-email?redirect=<web-cliente>`. La plantilla "Confirm signup" arma el link con `{{ .RedirectTo }}` y un `token_hash`; con la plantilla por defecto de Supabase, `/confirmar-email` canjea el `?code=` (solo en el mismo navegador).
  - `/privacidad` es la política de privacidad pública que figura en Google Cloud. No usa la sesión: no le pongas post-login ni la cambies de ruta.
  - Después del login llama a `GET /auth/me` y manda al `redirect` (solo `https://*.menyu-app.com`, o `*.menyu.local` en local) o a la app del rol.
  - Los links del mail traen un `token_hash` que se canjea con `verifyOtp` (plantillas: `docs/auth/VariablesACambiar.md`).
  - La sesión vive en la cookie de dominio compartido de `@menyu/auth-client` (`VITE_AUTH_COOKIE_DOMAIN`). web-admin la lee desde la 4.5 y web-staff desde la 4.6. La cookie es `sb-<ref>-auth-token`, pero si el token no entra en una (las cuentas de cliente y las de Google, que traen el nombre en `user_metadata`), `@supabase/ssr` la parte en `…auth-token.0`, `.1`: lo que la busque por nombre tiene que usar el prefijo, como `hayCookieDeSesion` de web-cliente.
  - Probar en local contra staging: `docs/auth/VariablesACambiar.md`, Desarrollo local.
- **web-admin** (`apps/web-admin`, `admin.<ambiente>`, puerto 5174) corre sobre la sesión de Supabase desde la entrega 4.5: toda la app va dentro de `RequireAuth` de `@menyu/auth-client`, ya no tiene login propio y el token de cada pedido sale de `tokenDeAcceso()` (ante un 401 renueva y reintenta una vez). El rol sale del perfil de `GET /auth/me` con `useRolActual()` (`store/contextStore.ts`): es el rol en el restaurante elegido, así que una persona puede ser OWNER de una marca y GERENTE de un restaurante de otra. ROOT no entra a las pantallas de datos (`/admin/*` lo devuelve a `/root`). El alta de personal es la pantalla Personal (`/admin/mozos`): invitar (`POST /auth/invitaciones`) y quitar acceso (`DELETE /restaurantes/:id/personal/:membresiaId`), con la matriz de `@menyu/types/permisos`.
- **web-staff** (`apps/web-staff`, `staff.<ambiente>`, puerto 5175) corre sobre la sesión de Supabase desde la entrega 4.6: toda la app va dentro de un `RequireAuth` que pide cualquier membresía, ya no tiene login propio y el cliente de la API se maneja como en web-admin. El contexto (`store/contextoStore.ts`, que reemplazó a `mozoStore`) sale del perfil sin pedirle nada a la API, y `rolesEnElRestaurante` da **todos** los roles en el restaurante elegido: de ahí salen qué vista le toca (COCINA a `/cocina`; MOZO y JEFE_SALON a `/mozo`; OWNER y GERENTE, las dos, con el selector) y qué puede hacer (atender un llamado es de MOZO y JEFE_SALON, que tienen un `Mozo`; editar un pedido no es del OWNER). `CobroModal` no manda `mozoId` ni `cobradoPorNombre`: quién cobró lo deduce el backend de la cuenta.
- **web-cliente** (`apps/web-cliente`, `mesa.<ambiente>`, puerto 5176) lee la sesión opcional del cliente, sin `RequireAuth`. "Ingresar" y "Registrarme" (header y menú lateral) van siempre a web-auth (`/` y `/crear-cuenta`) con el `redirect` a la pantalla actual; `/auth`, que era su login propio, quedó como un redirect a web-auth que conserva el `?volver=`. La cuenta es una sola, la de Supabase (`utils/cuenta.ts` y `hooks/useCuenta.ts`), y su token es el que va en `POST /sessions/open`. "Cerrar sesión" la cierra y la persona se queda en web-cliente. Sin las variables de Supabase, o en un host fuera del dominio de la cookie (los viejos de Vercel), la app anda igual, sin cuentas: el QR y el PIN entran como invitado (`comparteLaSesionDeWebAuth`). `POST /sessions/open` es público y su token solo dice a nombre de qué `Cliente` queda la mesa, no da permisos.
  - supabase-js se carga en diferido: `utils/authClientDiferido.ts` es el único que importa `@menyu/auth-client`, con un `import()`, y `hooks/useSesionDiferida.ts` reemplaza a `useSession` en esta app. **Ningún archivo de web-cliente puede importar el paquete de forma estática**, o Vite lo devuelve al bundle principal. Antes de cargarlo mira si hay cookie de sesión: quien entra sin cuenta no espera ningún chunk.
- En el seed, el `Usuario` OWNER de Marca Seed (`owner@menyu.com`) tiene un `supabaseUserId` ficticio que no existe en ningún proyecto de Supabase. Para iniciar sesión con él (desde la Fase 2) hay que reemplazarlo por el id de un usuario real del Supabase de staging; el seed no lo pisa.

---

## Arquitectura de frontends web

### Cuatro apps web independientes (Vercel)
```
apps/web-cliente/   → mesa.menyu-app.com     (comensal)
apps/web-staff/     → staff.menyu-app.com    (cocina + mozo web)
apps/web-admin/     → admin.menyu-app.com    (dueño/administrador)
apps/web-auth/      → auth.menyu-app.com     (login central, Supabase Auth)
```
La **landing pública** (`landing/menyu-landing`, HTML estático sin build) es la raíz `menyu-app.com` (`www` redirige con 301 ahí): la sirve un Worker de Cloudflare que publica Workers Builds desde el repo, no Vercel, y no entra en Turborepo ni en el CI. Ojo: Workers Builds publica en producción **cualquier rama que se pushee**, no solo `main`. Detalle en `landing/menyu-landing/README.md`.

La API (Railway) está en `api.menyu-app.com`. Staging: `<app>.staging.menyu-app.com`. Local: `<app>.menyu.local` (ver la sección Dominios de `docs/auth/specs/auth.md`). Los dominios viejos (`menyu-*.vercel.app`, `menyu-backend-*.up.railway.app`) siguen activos: no darlos de baja (QR impresos, webhooks de Mercado Pago). Las variables por plataforma: `docs/auth/VariablesACambiar.md`.

Cada una es un proyecto Vite independiente con su propio deploy en Vercel.
Un cambio en web-admin no afecta ni rebuilda web-cliente.

### Autenticación

**Flujo normal (usuario + contraseña, o Google):**
- El login es web-auth, la única pantalla de ingreso de MenYU. web-admin (4.5) y
  web-staff (4.6) no tienen login propio: leen la sesión de Supabase de la cookie
  de dominio compartido con `RequireAuth` de `packages/auth-client`.
- Después del login, web-auth manda a la app del rol (ROOT, OWNER y GERENTE a
  web-admin; JEFE_SALON, MOZO y COCINA a web-staff) y, con varios lugares,
  muestra el selector.
- Cada app exige lo suyo: web-admin, `esRoot` o una membresía OWNER o GERENTE;
  web-staff, cualquier membresía. A quien no le toca, la manda a web-auth, que la
  deriva a su app (sin loop).
- Del login propio no queda nada: `packages/auth` se borró en la 4.7 y la
  Fase 5 retiró sus endpoints, sus tablas y la pantalla `/auth` de
  web-cliente.
- La cuenta del cliente (Fase 4b) también se crea e inicia en web-auth, que la
  devuelve a web-cliente con el `redirect`. No da acceso al personal: no tiene
  `Usuario` ni membresías, y web-admin y web-staff la rechazan.

**Flujo alternativo QR/PIN (solo web-cliente):**
- Exclusivo de apps/web-cliente — nunca en web-admin ni web-staff
- No usa usuario ni contraseña — autentica una mesa, no un usuario
- Redirige directamente a la vista de menú de esa mesa
- No pide cuenta: sin ella entra como "Invitado"; con la cuenta del cliente
  iniciada, la mesa queda a su nombre

### Código compartido entre apps web

Vive en packages/:
- `packages/auth-client` → cliente de Supabase con la cookie de dominio compartido, `useSession`,
                     `RequireAuth`, `logout` y qué app le toca a cada perfil (Fase 4 de auth)
- `packages/ui`    → componentes visuales idénticos entre apps
                     Button, Input, Modal, Avatar, hooks compartidos
- `packages/types` → tipos TypeScript, y la matriz de quién invita y quita el
                     acceso (`permisos.ts`), que comparten web-admin y el test
                     de `puede-invitar.ts` del backend

**Regla para decidir si algo va a packages/:**
Un componente va a packages/ solo si se comporta exactamente igual sin importar el rol.
Si tiene lógica condicional por rol, vive en cada app por separado.

### Seguridad por separación de bundles
El código del admin no existe en el bundle del comensal.
Aunque el comensal no pueda acceder al panel admin, en la arquitectura anterior
el código JS era inspeccionable. Con las cuatro apps separadas eso no es posible.

---

## Entidades base del dominio (v1.0)

### Mesa / Sesión
- Una mesa tiene un QR interno (no URL). El cliente escanea desde la app.
- La sesión se abre al escanear y se cierra al pagar.
- `SESION_MESA` conecta mesa → cliente → pedidos → pagos.

### Pedido
- Un pedido tiene ítems (`PEDIDO_ITEM`) con modificaciones de ingredientes (`PEDIDO_ITEM_MOD`).
- Estados: `PENDIENTE → EN_PREPARACION → LISTO → ENTREGADO`.
- Se comunica en tiempo real vía Socket.io (canal por sesión).

### Pago
- Interfaz abstracta `PaymentProvider` — implementación concreta: Mercado Pago.
- Un pago cierra la sesión de mesa.

### Tipos TypeScript base en `@menyu/types`

```typescript
// Pedido
export type EstadoPedido = 'PENDIENTE' | 'EN_PREPARACION' | 'LISTO' | 'ENTREGADO' | 'CANCELADO'

export interface PedidoItem {
  id: string
  itemMenuId: string
  nombre: string
  cantidad: number
  precioUnitario: number
  modificaciones: ModificacionIngrediente[]
}

export interface ModificacionIngrediente {
  ingredienteId: string
  nombre: string
  accion: 'AGREGAR' | 'QUITAR'
}

export interface Pedido {
  id: string
  sesionId: string
  estado: EstadoPedido
  items: PedidoItem[]
  total: number
  creadoEn: string
}

// Cliente
export interface Cliente {
  id: string
  nombre?: string
  email?: string
  telefono?: string
  creadoEn: string
}

// Mesa
export interface Mesa {
  id: string
  restauranteId: string
  numero: number
  capacidad: number
  qrCode: string        // identificador interno, no URL
  activa: boolean
}

// Sesión
export type EstadoSesion = 'ABIERTA' | 'CERRADA' | 'PAGANDO'

export interface SesionMesa {
  id: string
  mesaId: string
  clienteId: string
  estado: EstadoSesion
  abiertaEn: string
  cerradaEn?: string
}

// Eventos Socket.io
export interface ServerToClientEvents {
  'order:updated': (pedido: Pedido) => void
  'order:new': (pedido: Pedido) => void
  'waiter:called': (sesionId: string) => void
  'session:closed': (sesionId: string) => void
}

export interface ClientToServerEvents {
  'order:create': (items: Omit<PedidoItem, 'id'>[]) => void
  'waiter:call': (sesionId: string) => void
}
```

---

## Discovery, logo, dirección y descuentos

Detalle, decisiones (D1 a D31) y checklists: `docs/plan-discovery-descuentos.md`. Mockups en `docs/mockups/`. Para probar en staging: `docs/checklist-qa-staging.md`.

**API** (prefijo `/api`):

| Ruta | Quién | Qué hace |
|---|---|---|
| `GET /discovery` | público | Hasta 50 restaurantes activos de marcas activas (por nombre; `logoUrl` = el del restaurante, si no el de su marca, si no `null`) y hasta 30 platos en oferta (por porcentaje de descuento mayor) |
| `GET /discovery/buscar?q=` | público | `q` de 2 a 60 caracteres. Ignora mayúsculas y acentos (extensión de PostgreSQL `unaccent`). Devuelve `{ ofertas, restaurantes, restaurantesConPlatos }` |
| `GET /discovery/restaurantes/:id` | público | Un restaurante y sus ofertas. 404 si no existe, no está activo o su marca no lo está |
| `GET /menu/:restauranteId` | público | Suma `restaurante.direccion`, `restaurante.logoUrl` (resuelto igual que en Discovery) y `descuentos[]`. 404 si el restaurante o su marca están dados de baja |
| `POST /sessions/open` | público | Con `tableCode` y `restauranteId` valida que la mesa sea de ese restaurante (409 si no); también acepta `restauranteId` + `pin`. 403 "Este restaurante no está disponible" si el restaurante o su marca están dados de baja y la mesa no tiene una sesión abierta (una sesión ya abierta se deja terminar) |
| `POST` y `DELETE /marcas/:id/logo` y `/restaurantes/:id/logo` | OWNER de la marca | Sube o quita el logo (PNG, JPEG o WebP de hasta 2 MB, en Supabase Storage) |
| `PATCH /restaurantes/:id` con `direccion` | OWNER de la marca | GERENTE y ROOT reciben 403 si envían `direccion` |
| `PUT` y `DELETE /items/:id/descuento` | OWNER o GERENTE asignado | `precioDescuento` (precio entero) o `porcentaje` (1 a 99), uno solo. ROOT recibe 403 |

Un descuento se guarda como `precio_descuento` (entero, con un CHECK en la base: mayor a 0 y menor que `precio_base`); el porcentaje no se guarda, se calcula. `precioVigente` es `precioDescuento` si hay, si no `precioBase`: con ese precio cobra el backend (los extras se suman a precio normal) y se reprecia el carrito de web-cliente.

**Rutas de web-cliente**:
- `/` es Discovery, el home público. `/ingresar-pin` redirige a `/`.
- `/restaurante/:id` es la pantalla del restaurante; `/restaurante/:id/mesa`, el ingreso a mesa (escáner de QR; el PIN queda detrás de un texto chico y `?pin` lo abre); `/restaurante/:id/carta`, la carta en modo vista (sin sesión y sin pedir).
- `/check-in?restaurantId=…&tableCode=…` es lo que codifica el QR impreso de cada mesa: abre la sesión y sigue al menú; si falla, ofrece el PIN.
- `/auth` acepta `?volver=` (solo rutas internas de la app).

**web-admin**: `/admin/marca` ("Marca y sucursales", solo OWNER) con el logo de la marca, el de cada sucursal y su dirección. El botón "Descuento" de la lista del menú lo ven OWNER y GERENTE. La consola de ROOT vive en `/root/*` (marcas, restaurantes con baja y reactivar, dueños y cuentas ROOT por invitación, e historial; solo ROOT, con carga aparte vía `React.lazy`): ver `docs/plan-consola-root.md` y, para probarla en local, `docs/probar-consola-root.md`.

**Fuera de alcance:** combos, fidelización, vigencia o programación de descuentos.

---

## Asistente de mesa (en curso, rama `feat/asistente`)

Chatbot de solo lectura sobre la carta y el local de un restaurante. Spec por fases: `docs/asistente/specs/asistente.md`; lo hecho en cada fase y las decisiones: `docs/asistente/specs/bitacora.md`. **Fase 1 (modelo de datos):** los datos del plato para el asistente van en `ItemMenu` (enums `TamanioPorcion`, `Temperatura`, `NivelPicante` y el array `etiquetasDietarias`, aparte del catálogo de `ClasificacionDieta`); `InformacionLocal` (1:1 con `Restaurante`, con el flag `asistenteHabilitado` y los servicios `Boolean?`: null = no declarado), `PreguntaFrecuente` y `RegistroAsistente` (una fila por pregunta, fuente de los límites de uso). Recomendado por el dueño = `recomendadoEn` no nulo. En el seed, Restaurante Seed tiene el asistente prendido y Restaurante Seed 2 no. **Fase 2 (API de administración):** `PATCH /items/:id` acepta los datos del plato (`null` borra; `porcionPersonas` se borra solo si el tamaño no es `PARA_N_PERSONAS`; `POST /items` no los acepta); `GET`/`PUT /restaurantes/:restauranteId/informacion-local` (upsert parcial, con el flag) y el CRUD de `/restaurantes/:restauranteId/preguntas-frecuentes` (edición con `PUT`), los dos con `@RequiereRol(...ADMINISTRACION)`, salvo `asistenteHabilitado`, que es **solo del OWNER** (lo exige `InformacionLocalService`, y en web-admin el interruptor va deshabilitado para el GERENTE); `GET /menu/:restauranteId` trae `restaurante.asistenteHabilitado`. Para probarlos con curl en local sin Supabase: la receta del JWKS local está en la entrada de la Fase 2 de la bitácora. **Fase 3 (web-admin):** el formulario del plato suma "Datos para el asistente" (`DatosAsistenteFields.tsx` + `datosAsistente.ts`: siempre los nueve campos con `null` en los vacíos; "para cuántas personas" solo con "Para N personas"; en el alta, `PATCH` después del `POST`); la pantalla **Asistente** (`/admin/asistente`, OWNER y GERENTE, sección Configuración) tiene el interruptor (solo el OWNER lo cambia), la información del local con los servicios en tri-estado (`ServicioTriestado`, radios "Sin dato / Sí / No") y el ABM de preguntas frecuentes, sobre `api.asistente`. Para probarla en el navegador en local: la receta de la entrada de la Fase 3 de la bitácora. **Fase 4 (endpoint):** `POST /api/asistente/:restauranteId/mensajes` es pública (en `PUBLICAS`) con body `{ mensajes: [{ rol: 'usuario' | 'asistente', contenido }] }` (`PeticionAlAsistente` de `@menyu/types`) y el token de la sesión de mesa opcional en `Authorization: Bearer` (`verificarSesionDeMesa`; de otro restaurante, `403 sesion_invalida`). Responde el UI message stream (SSE) del AI SDK; los errores son `{ codigo, mensaje }` (`ErrorDelAsistente`): con status si fallan antes del primer texto (un 429 de Google es `503 no_disponible_momentaneamente`) y en el evento `error` del stream si fallan después. Usa `ai@6` + `@ai-sdk/google@3` (`ai@7` es solo ESM y el backend es CommonJS) con la key en `GOOGLE_GENERATIVE_AI_API_KEY`; cambiar de modelo es `ASISTENTE_MODELO`, y de proveedor, `asistente/modelo.ts`. El `src` del backend no puede importar `@menyu/types` (el Dockerfile no lo compila): `errores.ts` y el DTO declaran la misma forma. Los tests reemplazan `MODELO_DEL_ASISTENTE` por un `MockLanguageModelV3` de `ai/test`: ninguna llamada real. El contexto incluye **exactamente los platos que muestra la carta pública**: la regla (categoría propia del restaurante, recomendado o con descuento) vive en `common/carta-publica.ts` (`enAlgunaSeccionDeLaCarta`) y la comparten `MenuService` y `ContextoService`; si cambia qué entra en la carta, hay que actualizar las dos. El system prompt (`asistente/system-prompt.ts`) tiene la regla 1 acotada a los datos de la carta y del local, una **regla 7** para lo fuera de tema (no es un dato faltante: no deriva al mozo) y **no recibe el nombre del restaurante**: `armarSystemPrompt(contexto)` lo toma del bloque de datos, así nada que cargue el dueño se concatena con las instrucciones. **Fase 5 (límites de uso):** los aplica `AsistenteService` (la ruta no tiene guards), después de validar y antes de registrar: sin token de mesa, el límite por IP (`LimitePorIpService`, storage en memoria de `@nestjs/throttler`, `429 limite_ip`); con token, el de la sesión (`429 limite_sesion`), y siempre el tope diario de todos los restaurantes desde la medianoche UTC (`503 no_disponible_hoy`). Los dos últimos son `count` de `RegistroAsistente` en la misma transacción que el insert, bajo un `pg_advisory_xact_lock` (`RegistroAsistenteService.iniciar`; desde la tanda 5 de la revisión de bugs ya no es serializable). `main.ts` configura `trust proxy` con `common/trust-proxy.ts`: 1 salto en Railway (`RAILWAY_ENVIRONMENT_ID`), 0 fuera de Railway, y `TRUST_PROXY_HOPS` para fijarlo a mano (nunca `true`). Ojo al probar sin llamar al modelo: Prisma Client carga el `.env` por su cuenta, así que sacarle la key a una copia del `.env` no alcanza. La receta que sí funciona está en la entrada de la Fase 5 de la bitácora. **Fase 6 (web-cliente):** el chat está en `src/components/asistente/`. `AsistenteDeLaCarta` (`BotonDelAsistente.tsx`, montado en `MenuView`) es el botón, solo con `restaurante.asistenteHabilitado`; el panel, su store (`asistenteStore.ts`) y el lector del stream (`streamDelAsistente.ts`, SSE a mano, **sin `@ai-sdk/react`**) se cargan con `React.lazy`: no los importes de forma estática desde la carta, o vuelven al bundle principal. El historial va en `sessionStorage` (`menyu_asistente:<restauranteId>`, solo lo confirmado; `conversacion.ts` borra el de los demás restaurantes al entrar a una carta). El token de mesa viaja solo si la sesión es del mismo restaurante, y con `403 sesion_invalida` se reintenta sin él. Los textos de cada código de error están en `avisos.ts`. Para probarlo en el navegador en local: la receta de la entrada de la Fase 6 de la bitácora. **Accesibilidad del chat (etapa 8 de `docs/a11y/plan-cliente.md`):** el chat se dibuja en un portal en el `<body>` y `AsistenteDeLaCarta` avisa si está abierto con `onAbiertoChange`, para que `MenuView` deje `inert` el encabezado y el `<main>` (con el botón del asistente adentro): no lo muevas adentro de lo inerte. La conversación (`role="log"`) lleva `aria-live="off"` y la respuesta que llega de a poco va con `aria-hidden`: lo que oye el lector es la región `status` del panel ("respondiendo…" y, al terminar, la respuesta entera una vez), así que no pongas el texto parcial en una región viva. El botón de enviar y el campo no se deshabilitan (perderían el foco): `aria-disabled` y `readOnly`. **Fase 7 (evaluación):** el set de prueba es `docs/asistente/set-prueba.json` (28 preguntas sobre el Restaurante Seed, con criterios `debe`/`noDebe` para marcar) y lo corre `scripts/asistente/evaluar.mjs` contra `ContextoService` y `ProveedorService`, sin límites ni registro. Sin `--correr` solo estima; cada corrida son 28 llamadas reales, no pisa una anterior y corta en el primer error (`--reanudar`). Los resultados, versionados en `docs/asistente/evaluacion/`, se marcan con `correcta` en el JSON y `--resumen` calcula la precisión. Si cambia el seed, cambian las respuestas esperadas: el set depende de esos datos. La línea base con el set v1 (`2026-11-01-google-gemini-3.1-flash-lite.json`) la **validó Lauti**: 27/28 (96,4 %), sin discrepancias. La corrida **vigente** es la del set v2 (`2026-11-02-google-gemini-3.1-flash-lite-v2.json`), del cierre de la rama: **28/28 (100 %), pre-evaluada por IA y pendiente de validación de Lauti**. **La elección del modelo quedó postergada**: solo había key de Google, así que `gemini-3.1-flash-lite` sigue de forma provisoria hasta comparar con otro proveedor. **Revisión de bugs, tanda 5 (2026-12-01, `docs/calidad/revision-bugs/09-asistente.md` y `10-correcciones-tanda-5.md`):** además de lo anterior, hay un tope diario **por restaurante** (`ASISTENTE_MAX_PREGUNTAS_DIA_RESTAURANTE=100`) y por IP (`ASISTENTE_MAX_PREGUNTAS_DIA_IP=30`); las preguntas simultáneas se esperan bajo un bloqueo de Postgres (con `lock_timeout` de 2 s: sin tope, los que esperan ocupan conexiones del pool) en vez de chocar; el token de una mesa cerrada da `403 sesion_invalida`; si el proveedor falla antes del primer texto el intento se devuelve (no cuenta para la mesa, el restaurante ni el tope global, **desvío de la spec**; el contador por IP, en memoria, sí lo cuenta); la descripción de cada plato entra al contexto cortada a 300 caracteres y el registro (`RegistroAsistente`, que **no es anónimo**: la sesión lleva a quien la abrió) se borra a los `ASISTENTE_RETENCION_DIAS` (90) con `/privacidad` actualizada; el tope de preguntas frecuentes (30) se aplica al crear y web-admin lo muestra. En web-cliente, el chat se cierra si el local apaga el asistente o si aparece la tarjeta de gracias (`MesaTerminadaContext` de `hooks/useMesaTerminada.ts`, que `SessionGuard` provee), un aviso que bloquea por hoy o por el local se levanta al volver a abrir el chat (`Aviso.pasajero`) y el del límite por IP devuelve la pregunta al campo.

---

## Comandos útiles

```bash
# Instalar todo desde la raíz
pnpm install

# Desarrollo (levanta todas las apps en paralelo)
pnpm dev

# Solo una app
pnpm --filter @menyu/api dev

# Build
pnpm build

# Prisma
pnpm --filter @menyu/api exec prisma migrate dev
pnpm --filter @menyu/api exec prisma studio

# Typecheck global
pnpm typecheck
```

---

## Reglas de desarrollo

- TypeScript estricto en todas las apps. Sin `any` salvo casos justificados.
- Los tipos van en `@menyu/types`, nunca duplicados en cada app.
- Los eventos de Socket.io **siempre** tipados vía `ServerToClientEvents` / `ClientToServerEvents`.
- Cada módulo de NestJS tiene su propio archivo `.module.ts`, `.controller.ts`, `.service.ts`.
- El patrón de pagos es `PaymentProvider` — nunca llamar Mercado Pago directamente desde el controller.
- El QR es un identificador interno de la app, **no** una URL directa a una ruta web.
- Cada feature nueva de frontend va en la app correspondiente a su rol: web-cliente, web-staff o web-admin.
- El login QR/PIN del comensal es independiente del login común — nunca mezclarlos. web-cliente no monta `RequireAuth`: su sesión de mesa no es una cuenta, y la cuenta del cliente (Fase 4b) es opcional, solo con `useSesionDiferida`.
- Componentes compartidos entre apps van en packages/ui o packages/auth-client. Nunca duplicar lógica idéntica en cada app.
- Nunca agregar lógica de un rol en la app de otro rol. El comensal no debe tener acceso al código del admin ni siquiera en el bundle compilado.

---

## Scope v1.0 (MVP — semanas 1-7)

Incluye: auth, sesión de mesa vía QR interno, menú digital, pedidos con modificación de ingredientes, llamado al mozo, pago con Mercado Pago, panel de cocina en tiempo real, panel de admin (CRUD menú, mesas, mozos), logo y dirección de marcas y restaurantes, descuentos en ítems y Discovery (home público y anónimo con restaurantes y platos en oferta, búsqueda sin acentos, carta en solo lectura e ingreso a mesa desde la app; issues #350 a #354, #104 y #110).

**No incluye en v1.0:** pagos divididos, combos (tampoco como promos en Discovery), motor de recomendaciones, chatbot. Esas son v2.0.

---

## GitHub Projects

La gestión del proyecto se realiza íntegramente en GitHub. Jira es usado por la cátedra de forma independiente y no es la fuente de verdad del equipo.

- **Organización:** `MenYUorg`
- **Repositorio:** `MenYUorg/MenYU`
- **Handle del autor principal:** `lautiod`
- **Project ID (GraphQL):** `PVT_kwDOEHoLEs4BU0UP`
- **Project número:** `#1` bajo la organización `MenYUorg`

### Vistas del board
- **Kanban:** gestión día a día de tareas del equipo
- **Roadmap:** vista temporal con campos custom `Inicio` y `Fin` (tipo date)

### Notas técnicas para automatización con `gh` CLI
- Requiere scope `project`: `gh auth refresh -s project`
- Los sub-issues **no se agregan automáticamente** al Project — deben añadirse vía mutación GraphQL `addProjectV2ItemById` usando el `node_id` de cada issue
- Los campos custom de fecha usan inline fragments tipados: `... on ProjectV2Field` para campos estándar/date
- Entorno: Windows con Git Bash — sin `jq` ni `python3` disponibles por defecto; usar `gh api --jq` para parsear JSON inline
- Sub-issues se vinculan vía: `gh api --method POST "/repos/MenYUorg/MenYU/issues/PARENT_NUM/sub_issues" -f sub_issue_id="CHILD_NUM"`
