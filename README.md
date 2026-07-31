# local-toolbar

Copiá cualquier elemento de tu UI, con su componente React y su ubicación en el
código, para pasárselo a un agente.

```txt
[<a class="ml-auto inline-block text-sm" href="#">Forgot your password?</a> in LoginForm (at components/login-form.tsx:46:19)]
```

Un copycat de [react-grab](https://github.com/aidenybai/react-grab) construido
sobre el design system del proyecto `portfolio`.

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

## Usarlo en un proyecto

**Vite** — al tope del entry, **antes** de los imports de React:

```ts
if (import.meta.env.DEV) {
  import("local-toolbar");
}
```

El orden importa: bippy se instala en `__REACT_DEVTOOLS_GLOBAL_HOOK__`, que
React lee una sola vez al montar. Si llega tarde no toma, y el core lo avisa en
consola en vez de fallar callado.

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
