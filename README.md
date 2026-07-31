# local-toolbar

Copiá cualquier elemento de tu UI, con su componente React y su ubicación en el
código, para pasárselo a un agente.

```txt
[<a class="ml-auto inline-block text-sm" href="#">Forgot your password?</a> in LoginForm (at components/login-form.tsx:46:19)]
```

Un copycat de [react-grab](https://github.com/aidenybai/react-grab) construido
sobre el design system del proyecto `portfolio`.

## Requisitos

Node ≥ 22.13 y pnpm 11 (lo fija `packageManager`, así que corepack lo resuelve
solo). pnpm 11 aplica dos políticas de supply-chain que conviene conocer: rechaza
paquetes publicados hace menos de 24 h, y exige aprobar los build scripts —
`esbuild` está aprobado en `pnpm-workspace.yaml` porque necesita su postinstall
para enlazar el binario nativo.

## Probarlo

```bash
pnpm install
pnpm --filter @local-toolbar/playground dev
```

Abrí `http://localhost:5173`, apretá <kbd>Alt</kbd>+<kbd>A</kbd>, pasá el mouse
por encima de cualquier elemento y copiá con <kbd>⌘C</kbd>.

| Tecla | Acción |
|---|---|
| `Alt+A` | Activar / desactivar |
| `↑` / `↓` | Subir / bajar por el árbol de componentes |
| `⌘C` / `Ctrl+C` | Copiar el contexto |
| `Shift` + click | Agregar o quitar de la multi-selección |
| Click | Abrir en el editor |
| `F` | Alternar freeze |
| `Escape` | Desactivar |

## Instalarlo en otro proyecto

Todavía no está publicado en npm. Se instala linkeando el paquete:

```bash
# una sola vez, en este repo
pnpm --filter local-toolbar build

# desde cualquier otro proyecto
pnpm add link:/ruta/a/local-toolbar/packages/core
```

Queda declarado en el `package.json` del proyecto y apunta al source, así que
cualquier cambio en el core se ve al instante sin re-empaquetar. Si preferís no
tocar el `package.json`, `pnpm link /ruta/a/local-toolbar/packages/core` hace lo
mismo de forma imperativa.

> **`pnpm link --global <nombre>` no existe más.** No es un bug de instalación:
> pnpm lo removió a propósito. En pnpm 11 el error lo dice explícito —
> `ERR_PNPM_LINK_BAD_PARAMS: Cannot link by package name. Use a relative or
> absolute path instead` — mientras que pnpm 10 fallaba con un mensaje confuso
> (*"Symlink path is the same as the target path"*). Linkear por ruta es la
> forma soportada, no un rodeo.

Después, **como primer import estático** de tu entry:

```ts
import "local-toolbar";

import { createRoot } from "react-dom/client";
```

El orden importa y la forma también. bippy se instala en
`__REACT_DEVTOOLS_GLOBAL_HOOK__`, que React consulta al inicializarse. Un
`await import("local-toolbar")` arriba de todo **no** alcanza: los imports
estáticos de ESM se hoistean, así que `react-dom` se inicializa igual primero.

Si llega tarde, el grab **sigue funcionando** — el fiber se lee del nodo DOM, no
del hook — pero la resolución de source pierde cobertura, y el core lo dice en
consola.

Para producción, guardá el import con tu bundler (`import.meta.env.DEV`,
`process.env.NODE_ENV`) o dejá que el propio paquete se desactive: no se monta
si `NODE_ENV === "production"`.

## Estructura

```
packages/tokens/   el design system de portfolio como CSS + TS portable
packages/core/     el overlay
apps/playground/   fixture React 19 + Vite
```

## Comandos

```bash
pnpm test                                # toda la suite
pnpm typecheck                           # todos los paquetes
pnpm --filter local-toolbar size         # presupuesto de bundle
```

## Documentación

- **[Cómo funciona](docs/how-it-works.md)** — arquitectura interna, el problema
  del mapeo DOM → source, y los tres problemas difíciles del sistema.
- [Spec de diseño](docs/superpowers/specs/2026-07-30-tokens-and-core-overlay-design.md)
  — las decisiones y la evidencia que las produjo.
- [Plan de implementación](docs/superpowers/plans/2026-07-30-tokens-and-core-overlay.md)

## Estado

El core funciona: 80 tests, typecheck limpio, 15.4 KB gzip, y verificado contra
una app React 19 real. Pendientes los sub-proyectos 3 a 5 — CLI de instalación,
extensión de browser y landing.
