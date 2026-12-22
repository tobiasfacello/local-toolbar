# local-toolbar — extensión de Chrome

El overlay en cualquier dev server local, sin tocar el código del proyecto.

## Por qué una extensión

Integrarlo por código obliga a elegir entre dos cosas incompatibles: cargar
**antes que React** (para que la instrumentación tome y la resolución de source
sea completa) y **no llegar a producción**. Cualquier import vive en el repo, se
commitea y aparece en los PRs.

Un content script con `run_at: "document_start"` corre antes que cualquier
script de la página, así que gana la carrera contra React sin que exista una
sola línea en el repo del proyecto.

## Instalar

```bash
pnpm --filter local-toolbar build      # el core primero
pnpm --filter @local-toolbar/extension build
```

Después, en Chrome:

1. `chrome://extensions`
2. Activá **Modo de desarrollador**
3. **Cargar descomprimida** → elegí `apps/extension/dist`

Recargá la pestaña del dev server y apretá <kbd>Alt</kbd>+<kbd>A</kbd>.

Cada vez que rebuildeés el core, corré el build de la extensión y apretá
recargar en `chrome://extensions`.

## Dónde corre

Solo en `localhost` y `127.0.0.1`, en cualquier puerto — los match patterns de
Chrome ignoran el puerto. No corre en ningún sitio público, ni siquiera en tus
propios deploys.

Si servís con `vite --host` y entrás por la IP de red (`192.168.x.x`), no va a
matchear: los match patterns no admiten wildcards en el medio del host. Agregá
la IP a `matches` en `manifest.json` y rebuildeá.

## Dos detalles que lo hacen funcionar

**`world: "MAIN"`** — por defecto los content scripts corren en un mundo
aislado, con su propio `window`. Ahí `__REACT_DEVTOOLS_GLOBAL_HOOK__` no es el
de la página, así que bippy instrumentaría un objeto que React nunca lee. El
mundo principal es obligatorio, no una optimización. Requiere Chrome 111+.

**`document_start`** — a esa altura `document.body` todavía no existe. El core
lo contempla: instala la instrumentación en el acto y difiere el montaje del
DOM hasta `DOMContentLoaded`.

## Atajos

| Tecla | Acción |
|---|---|
| `Alt+A` | Activar / desactivar |
| `↑` / `↓` | Subir / bajar por el árbol de componentes |
| `⌘C` / `Ctrl+C` | Copiar el contexto |
| `Shift` + click | Agregar o quitar de la multi-selección |
| Click | Abrir en el editor |
| `F` | Alternar freeze |
| `C` | Comentar un elemento |
| `E` | Ajustar un elemento |
| `Escape` | Desactivar |
