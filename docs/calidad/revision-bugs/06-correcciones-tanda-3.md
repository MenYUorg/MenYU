# Revisión de bugs — Correcciones de la tanda 3 (login y permisos)

Rama: `fix/revision-bugs` (sobre `main` en `32622de`), 2026-12-01. **Cambios sin commitear.** Los hallazgos están en [05-login-y-permisos.md](05-login-y-permisos.md).

Regla de trabajo: cada arreglo lleva un test que **falla antes y pasa después**.

Decisiones del equipo (2026-11-30): **B-45**, cada local puede crear clasificaciones, pero solo renombrar o borrar las que no usa ningún otro; **B-49**, publicar la landing solo desde `main` (configuración en Cloudflare, pendiente).

## Qué se corrigió

| ID | Qué cambia para quien usa la app | Cómo |
|---|---|---|
| **B-42** | Diez PIN incorrectos bloquean solo a la conexión que los hizo, no a todo el restaurante | Intentos por restaurante **e IP** (10), con un tope general por restaurante (40). Igual con el código de sesión: 5 por IP, 15 por mesa |
| **B-43** | (Sin efecto visible) Ya no se puede llenar la memoria del backend | Forma y largo máximo de cada campo de `POST /sessions/open`; el contador de intentos tiene un tope de claves |
| **B-44** | Un corte de red ya no saca a nadie de la app | El error de red no se toma como sesión perdida; al abrir sin red se ofrece reintentar |
| **B-45** | Un local no puede cambiar las etiquetas de dieta que usa otro ("Otros locales usan esta clasificación…") | `clasificaciones.service.ts` |
| **B-46** | Un bucle de ingresos desde una conexión se frena | Hasta 60 ingresos por minuto por IP (429) |
| **B-47** | En el historial figura quien cobró de verdad | El cobro ya no acepta un nombre escrito a mano; se muestra el mozo o la cuenta |
| **B-48** | "Administración de MenYU (Root)" lleva a la consola | `web-auth/src/lib/destinos.ts` |
| **B-50** | A quien le quitan o cambian el acceso, la app se actualiza sola | Al volver a la pestaña y cada 5 minutos se pide el perfil: sin acceso va a "sin acceso"; si cambió el rol o los lugares, recarga |
| **B-51** | Un nombre raro en la invitación se rechaza antes de mandar el mail | DTO |
| **B-52** | La foto de un plato solo se pone subiéndola | Se quitó `imagenUrl` del alta y la edición |
| **B-53** | Con la mesa cerrada no se cambia la división; recuperar un nombre tiene 10 intentos; al entrar a otra mesa la app olvida el comensal anterior | `comensales.service.ts`, `sessionStore.ts` |
| **B-54** | (Sin efecto visible) 400 en vez de 500 | `GET /clasificaciones` |
| **B-55** | Un cliente que recupera la contraseña vuelve a la pantalla de la que venía, **si abre el link en el mismo navegador** | web-auth recuerda el destino una hora (`lib/vuelta.ts`) |
| **B-56** | "Atrás" ya no muestra los lugares de otra persona | `/elegir` comprueba la sesión |
| **B-57** | Ninguna app se puede cargar dentro de otro sitio | Cabeceras en los cuatro `vercel.json` |
| **B-60** | (Equipo) Los e2e ya no usan las claves de staging | `jest.e2e.config.js` |

### Agregados después (2026-12-01): B-58 y B-59

| ID | Qué cambia para quien usa la app | Cómo |
|---|---|---|
| **B-58** | Al entrar al panel ya no se piden datos con el restaurante que quedó de otra cuenta. Se ve "Cargando…" un instante en lugar de la pantalla | `contextStore.ts`: no usa el guardado hasta comprobarlo; `Shell` espera la primera carga |
| **B-59** | La pantalla "No pudimos revisar a qué tenés acceso" tiene **"Cerrar sesión"**; web-staff ya no muestra "no tenés restaurante" mientras carga | `RequireAuth.tsx`; `web-staff/src/App.tsx` |

Verificación: typecheck y lint pasan; web-admin 1109, web-staff 820 y `packages/auth-client` 95 tests. Estos cambios son chicos y no pasaron por el `revisor`.

## Revisión independiente

El subagente `revisor` aprobó con observaciones. Qué se hizo con cada una:

| Observación | Resultado |
|---|---|
| El tope de 100 personas por mesa (agregado para B-46) permitía que cualquiera con el QR dejara afuera a los comensales de verdad | **Se quitó.** B-46 queda con el límite por IP |
| En el check-in por QR, un 429 se mostraba como "Revisá tu conexión" | Corregido: muestra lo que dice el servidor |
| Al volver a la pestaña el perfil se pedía dos veces | Corregido |
| Los nombres inventados ya guardados se seguían mostrando | Corregido: la cuenta gana al texto guardado (que queda solo para cobros viejos sin mozo ni cuenta) |
| Un comensal guardado de otra mesa podía dar 404 | Corregido |

## Riesgos que quedan

- **B-42:** quien use cuatro conexiones distintas todavía puede bloquear el PIN de un restaurante 15 minutos. El QR sigue andando.
- **B-46:** quien tenga el QR puede seguir abriendo la mesa desde afuera (hasta 60 veces por minuto). Es propio de un QR que no vence.
- El límite de 60 ingresos por minuto es por IP para toda la plataforma: muchas personas detrás de la misma (datos móviles) lo comparten. Además, los contadores viven en memoria: se reinician con cada deploy.
- **B-50:** si ROOT suma o da de baja una sucursal, las pestañas abiertas de quien es dueño se recargan.

## Pendiente

- **B-49 (Cloudflare):** en *Workers & Pages → `menyu` → Settings → Build → Branch control*, dejar `main` como rama de producción y desactivar las builds de otras ramas (o que su comando sea `npx wrangler versions upload`, que no publica). Documentación: [Build branches](https://developers.cloudflare.com/workers/ci-cd/builds/build-branches/). Después, actualizar la advertencia de `landing/menyu-landing/README.md` y `landing/wrangler.jsonc`.
- **B-46:** reusar el comensal cuando quien vuelve a escanear ya estaba en la mesa (pide un cambio en la app del comensal).

## Verificación (2026-12-01)

| Chequeo | Resultado |
|---|---|
| `pnpm typecheck` | Pasa (10 paquetes) |
| `pnpm lint` | Pasa (9 tareas) |
| Integración (e2e contra Postgres descartable, por carpetas; migraciones y drift con `pnpm test:integracion`) | 23 suites y 286 tests; sin diferencias de esquema |
| web-staff / web-admin / web-cliente / web-auth | 819 / 1105 / 1382 / 109 tests |
| `packages/auth-client` / `packages/ui` | 94 / 163 tests |

La corrida completa de `pnpm test:integracion` en un solo proceso se cayó dos veces por el problema conocido de Node en esta máquina (`0xC0000409`) y una por el bloqueo de OneDrive; por carpetas pasa todo.

**No se probó en un navegador.** Falta, en staging:
1. Entrar a una mesa por PIN y por QR (comprobar además que el backend ve la IP real: dos celulares en redes distintas no comparten el límite).
2. Tablet o celular de web-staff: apagar el wifi más de una hora y volver. No tiene que ir al login.
3. Quitarle el acceso a una cuenta con la app abierta y volver a la pestaña.
4. Cuenta ROOT que además sea dueña: elegir "Administración de MenYU".
5. Recuperar la contraseña de una cuenta de cliente desde la carta.
6. Cobrar una mesa y revisar el nombre en el historial.
