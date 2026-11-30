# Revisión de bugs — Tanda 0: línea base

Rama: `fix/revision-bugs` (creada desde `feat/a11y-cliente`, 2026-11-27).
Estado: **detección terminada, sin correcciones aplicadas**. Falta la parte que necesita Docker (ver al final).

Método: correr lo que el repo ya tiene (typecheck, lint, tests unitarios, auditoría de dependencias) para separar lo que ya está roto del ruido del entorno, antes de revisar el código a mano.

## Resultados

| Chequeo | Resultado |
|---|---|
| `pnpm typecheck` (10 paquetes) | Pasa. Al principio fallaba en el backend (14 errores sobre `listoEn`): el cliente de Prisma generado estaba viejo. Se regeneró con `prisma generate`; no era un bug del código |
| `pnpm lint` | Pasa, 0 warnings, en las 4 apps web. El backend y `types`, `ui` y `auth-client` no tienen lint (ver B-03) |
| Tests `ui` / `auth-client` / `web-auth` / `web-staff` | 151 / 84 / 93 / 763, todos pasan |
| Tests `web-cliente` | 1320, todos pasan |
| Tests `web-admin` | Todos pasan (58 archivos; uno hubo que correrlo aparte por un error de entorno) |
| Tests `api` (backend) | 2849 pasan, 36 saltados a propósito, **0 fallan**. 7 suites no cargaron por un error de entorno y pasan al repetirlas (116 tests) |
| Tests de `scripts/` | 89 de 89 |
| `pnpm test:integracion` (Postgres descartable, puerto 5434) | 244 tests en 17 suites, todos pasan. Las 42 migraciones se aplican desde cero y no hay drift contra `schema.prisma`. El contenedor se borra solo. Al final Jest avisa que no salió solo (B-06) |
| `pnpm audit --prod` | 29 vulnerabilidades (1 crítica, 14 altas, 12 moderadas, 2 bajas), casi todas en el backend (ver B-01 y B-02) |

Ningún test falló por una razón de código. Todos los fallos de la corrida fueron del entorno (B-05).

## Hallazgos

### B-01 · Dependencias de producción con vulnerabilidades altas · severidad: alta · confianza: confirmada (versiones), alcance por confirmar

`pnpm audit` marca versiones instaladas con falla conocida de denegación de servicio (DoS):

| Paquete | Instalada | Corregida en | Dónde se usa |
|---|---|---|---|
| `multer` | 2.1.1 | 2.5.0 | Subida de logos (storage). Confirmar en la tanda 4 quién puede llegar a esa ruta |
| `ws`, `engine.io`, `socket.io-parser` | vía `socket.io` 4.8.3 | `ws` 8.21.0, `engine.io` 6.6.10, `socket.io-parser` 4.2.7 | El gateway de tiempo real. Confirmar en la tanda 2 si el handshake exige autenticación antes de aceptar la conexión |
| `body-parser` | vía `express` | 2.4.0 | Todas las rutas con body |
| `js-yaml` | vía `@nestjs/swagger` | 4.3.2 | Solo documentación |
| `deepmerge-ts`, `effect`, `source-map-js` | vía `prisma` | ver `pnpm audit` | Herramientas de Prisma, no corren con las peticiones |

**Impacto:** un cliente puede dejar el backend sin memoria o sin CPU con peticiones armadas. Los de `socket.io` y `body-parser` pueden pegar sin sesión; los de `multer` no.
**Arreglo propuesto:** actualizar esas dependencias (parches y menores), correr los tests y agregar `pnpm audit --prod --audit-level high` al CI para enterarse a tiempo.

### B-02 · `proxy-addr` "crítica": probablemente no aplica · severidad: informativa · confianza: probable

La falla es un IP spoofing por una subred IPv4-mapped en la lista de confianza. El backend configura `trust proxy` con un **número de saltos** (`common/trust-proxy.ts`), no con subredes, así que esa vía no se usa. No hace falta correr a arreglarlo, pero se resuelve solo con la actualización de B-01. Se reconfirma en la tanda 5 con el límite por IP del asistente.

### B-03 · Sin lint en el backend ni en los paquetes compartidos · severidad: baja · confianza: confirmada

`@menyu/api` dice "lint pendiente" y `types`, `ui`, `auth-client` y `config` dicen "lint not configured". El lint de las apps web (con `jsx-a11y`) no recorre `packages/ui`, así que los componentes compartidos escapan del lint de accesibilidad. Es una deuda, no un fallo.

### B-04 · El cliente de Prisma no se regenera solo · severidad: baja (experiencia de desarrollo) · confianza: confirmada

Tras traer una migración nueva, `typecheck` y los tests fallan con errores confusos (`listoEn does not exist...`) hasta correr `prisma generate`. Pasó al empezar esta revisión. El CI lo hace a mano (`ci.yml`, líneas 33 y 175). Se podría correr en un `postinstall` del backend.

### B-05 · OneDrive rompe los tests al azar (`EBUSY`) · severidad: media para el equipo · confianza: confirmada

Con el repo dentro de OneDrive, Jest y Vitest fallan al azar con `EBUSY: resource busy or locked` al leer archivos de `node_modules`. En dos corridas completas fallaron archivos distintos cada vez (14 suites del backend, 1 de web-admin, 2 de web-cliente por timeout), y todos pasaron al repetirlos aislados. No es un bug del código, pero hace que un `pnpm test` completo falle sin motivo y puede tapar una falla real.
**Arreglo propuesto:** excluir `node_modules` de la sincronización de OneDrive, o trabajar el repo fuera de OneDrive.

### B-06 · Los tests de integración dejan conexiones abiertas · severidad: baja · confianza: confirmada

Al terminar, Jest imprime "Jest did not exit one second after the test run has completed": algún test deja una conexión o un timer abierto (probablemente Prisma, Socket.io o un `setInterval` sin cerrar). No rompe nada hoy, pero un cierre que se cuelga puede dejar un job de CI esperando. Se puede ubicar con `--detectOpenHandles`.

## Estado de la tanda

Terminada. La integración se corrió el 2026-11-29, con Docker ya levantado.
