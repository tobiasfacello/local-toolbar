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
git clone https://github.com/tobiasfacello/local-toolbar.git
cd local-toolbar
pnpm install
pnpm --filter @local-toolbar/playground dev
```

Abrí `http://localhost:5173`, apretá <kbd>Alt</kbd>+<kbd>A</kbd>, pasá el mouse
por encima de cualquier elemento y copiá con <kbd>⌘C</kbd>. Una pill flotante
queda siempre visible en un borde de la pantalla (se arrastra a cualquier
otro): su botón principal entra al modo comentario, y el de al lado abre el
command palette — lo mismo que <kbd>⌘K</kbd>.

| Tecla | Acción |
|---|---|
| `Alt+A` | Activar / desactivar |
| `↑` / `↓` | Subir / bajar por el árbol de componentes |
| `⌘C` / `Ctrl+C` | Copiar el contexto |
| `Shift` + click | Agregar o quitar de la multi-selección |
| Click | Abrir en el editor |
| `F` | Alternar freeze |
| `A` | Correr el audit de accesibilidad |
| `⌘⇧C` | Copiar los hallazgos del audit |
| `C` | Modo comentario |
| `E` | Ajustar un elemento |
| `O` | Inspeccionar Open Graph |
| `⌘K` / `?` | Abrir el command palette |
| `⌘.` | Esconder / mostrar la toolbar |
| `Alt+Shift+L` | Reactivar cuando está deshabilitada |
| `Escape` | Cerrar lo que esté abierto, un nivel por vez |

## Apagarla sin desinstalarla

<kbd>⌘K</kbd> abre el command palette, que también es desde donde se apaga:
buscá "deshabilitar" y vas a encontrar **en esta sesión** (dura hasta que
cerrás la pestaña) o **en este dominio** (sobrevive al reload).
<kbd>Alt+Shift+L</kbd> la vuelve a prender, y funciona incluso estando apagada
— sin eso, "deshabilitar en este dominio" sería una puerta de una sola
dirección, porque el flag vive en un storage que no tenés por qué conocer.

<kbd>⌘.</kbd> es otra cosa: esconde la interfaz sin dejar de escuchar. Es la
tecla de "sacá esto de mi screenshot".

No existe "habilitar en producción". Siempre es local — de ahí el nombre.

## Open Graph

<kbd>O</kbd> lee los meta tags de la página y arma la tarjeta como la vería
Slack o X, recortada a 1.91:1 igual que ellos. Los problemas salen por el mismo
store que el audit de accesibilidad, así que <kbd>⌘⇧C</kbd> los copia en el
formato que tu agente ya sabe leer.

Chequea lo que rompe en producción y no localmente — sobre todo un `og:image`
relativo, que resuelve perfecto en tu navegador y no resuelve nada para un
scraper que no conoce tu origen.

## Comentarle a tu agente sobre la página

<kbd>C</kbd> cambia el cursor y arma un comentario sobre el elemento que
señales. Al enviarlo queda un pin anclado al DOM, que sobrevive al reload y se
re-ancla solo cuando la app vuelve a renderizar.

Lo que hace que valga más que un mensaje suelto es lo que viaja con él:

```txt
[<img class="hero" src="data:image/gif;base64,…" /> in MissingAlt (at App.tsx:40:8)]
  comment — Falta el alt de esta imagen
```

### Adjuntar imágenes

Pegá con <kbd>⌘V</kbd> o arrastrá un archivo sobre el comentario para sumarle
referencias: el frame de Figma que dice cómo debería verse, una captura de otra
parte de la pantalla, cualquier cosa que describir en prosa haría peor. No hay
zona de drop reservada — aparece sólo cuando estás arrastrando algo.

Entran hasta cuatro imágenes por comentario, hasta 2 MB en total. Lo que ya
cabe pasa intacto, así que un GIF sigue animado; lo que se pasa de 1600 px se
redimensiona y se recodifica a WebP. Una imagen que no entra se rechaza con un
mensaje y nunca se lleva puesto el comentario.

### Ajustar un elemento

<kbd>E</kbd> y un click abren el mismo comentario con controles: tamaño, padding,
margin, gap, radio, tipografía, colores, texto y orden entre hermanos. Cada
cambio se ve en la página al instante. También se llega desde un comentario
común, con el botón de ajustes al lado de *Send*.

Al enviarlo viaja como un comentario más, con lo que había y lo que probaste:

```txt
[<li class="item">Third item</li> in ListItem (key="c") (at App.tsx:12:8)]
  comment — Que respire más
  
  Ajustes probados en el navegador. Aplicalos en el código con los tokens del proyecto:
  padding-top: 0px → 24px
  text: "Third item" → "Third item ajustado"
  order: 3/3 → 2/3
```

El toolbar nunca toca tu código: lo escribe el agente. Mientras tanto la prueba
queda puesta, y sale sola cuando el comentario se resuelve o se borra — desde ahí,
lo que ves es el código. <kbd>Esc</kbd> la descarta antes de enviar, y un reload
también la saca (el comentario queda).

El texto sólo se edita cuando el elemento tiene un único tramo de texto, sin
etiquetas adentro.

La idea viene del editor de [antiwebslop](https://antiwebslop.com); la
implementación es propia y no usa su código.

### Leerlos desde el agente

Para que un agente los lea, levantá el puente y agregalo a tu `.mcp.json`:

```json
{
  "mcpServers": {
    "local-toolbar": {
      "command": "node",
      "args": ["/ruta/a/local-toolbar/apps/bridge/bin/cli.js", "mcp"]
    }
  }
}
```

Expone tres herramientas: `list_comments`, `get_comment` y `resolve_comment`.
Cuando el agente resuelve uno, el pin desaparece de la página en el próximo
sync — el navegador sigue siendo la fuente de verdad y aprende la resolución
por la respuesta del sync.

Si preferís no usar MCP, el mismo proceso sirve HTTP en `127.0.0.1:7331`:

```bash
node apps/bridge/bin/cli.js          # sólo HTTP
curl -s http://127.0.0.1:7331/comments
```

Los comentarios viven en `chrome.storage.local` con la extensión, o en
`localStorage` por el camino npm. El screenshot del elemento sólo lo puede
capturar la extensión — `captureVisibleTab` devuelve lo que el compositor
dibujó, mientras que las librerías DOM-a-canvas reimplementan el layout y fallan
justo en gradientes, `backdrop-filter` y fuentes web.

Las imágenes las escribe el daemon en `~/.local-toolbar/attachments/`, y
`get_comment` le pasa al agente la ruta en vez del base64: la lee cuando la
necesita en vez de cargarla en contexto en cada llamada. Resolver un comentario
libera sus imágenes en el acto, y el daemon barre los archivos que ya no
referencia nadie cada vez que arranca.

## Usarlo en tus proyectos

**La forma recomendada es la [extensión de Chrome](apps/extension/README.md)**:
funciona en cualquier dev server local, carga antes que React, y no deja una
sola línea en el repo del proyecto.

```bash
pnpm --filter local-toolbar build
pnpm --filter @local-toolbar/extension build
# chrome://extensions → Modo desarrollador → Cargar descomprimida → apps/extension/dist
```

## Instalarlo como dependencia

Si en cambio querés que el overlay viaje con el proyecto, todavía no está
publicado en npm, así que hay dos vías según tengas el repo clonado o no.

### Con el repo clonado — recomendado

```bash
# una sola vez, en el repo
pnpm --filter local-toolbar build

# desde cualquier otro proyecto
pnpm add link:/ruta/a/local-toolbar/packages/core
```

Queda declarado en el `package.json` del proyecto y apunta al source, así que
cualquier cambio en el core se ve al instante sin re-instalar. Si preferís no
tocar el `package.json`, `pnpm link /ruta/a/local-toolbar/packages/core` hace lo
mismo de forma imperativa.

### Directo desde GitHub — sin clonar

Funciona, pero con fricción. El paquete vive en un subdirectorio del monorepo y
`dist/` no está versionado, así que pnpm tiene que compilarlo al instalar — y
pnpm 11 exige permiso explícito para eso, **con el commit exacto**:

```yaml
# pnpm-workspace.yaml del proyecto consumidor
allowBuilds:
  esbuild: true
  "local-toolbar@https://codeload.github.com/tobiasfacello/local-toolbar/tar.gz/<sha>#path:packages/core": true
```

```bash
pnpm add "github:tobiasfacello/local-toolbar#path:packages/core"
```

Corré el `pnpm add` primero sin el `allowBuilds`: el error te imprime el spec
completo con el sha para copiar y pegar. Hay que actualizarlo en cada commit
nuevo, así que esta vía sirve para probar, no para uso diario.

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

### Mantenerlo fuera de producción

El paquete se distribuye pre-bundleado, así que **no puede autodesactivarse**:
esbuild resuelve `process.env.NODE_ENV` al compilar el bundle, no al compilar tu
app, y el chequeo interno llega ya evaluado. Sacarlo de producción es
responsabilidad de la integración.

Un import estático guardado no alcanza — el bundler lo incluye igual. Guardarlo
con `if (import.meta.env.DEV) await import(...)` sí lo elimina del build, pero
como los imports estáticos de ESM se hoistean, el toolbar carga después de
`react-dom` y pierde cobertura de source.

La forma que resuelve las dos cosas a la vez es un plugin de Vite `apply:
"serve"` que inyecte un `<script>` clásico en el `<head>`: se ejecuta antes que
cualquier module script — es decir, antes que React — y el plugin no existe
durante `vite build`, así que el bundle de producción no lo referencia.

```ts
// vite.config.ts
plugins: [react(), localToolbar()]
```

Hay una implementación completa en
[`docs/how-it-works.md`](docs/how-it-works.md#cómo-se-integra).

## Estructura

```
packages/tokens/   el design system de portfolio como CSS + TS portable
packages/core/     el overlay
apps/extension/    extensión de Chrome: el overlay sin tocar el proyecto
apps/bridge/       puente HTTP + MCP entre los comentarios y el agente
apps/playground/   fixture React 19 + Vite
```

## Comandos

```bash
pnpm test                                # toda la suite
pnpm typecheck                           # todos los paquetes
pnpm --filter local-toolbar size         # presupuesto de bundle
```

## Documentación

**[Cómo funciona](docs/how-it-works.md)** — arquitectura interna, el problema del
mapeo DOM → source, y los tres problemas difíciles del sistema: la carrera del
hover, el aislamiento del overlay, y por qué ningún color sólido sirve para el
highlight.

## Estado

El core, la extensión y el puente funcionan: 267 tests, typecheck limpio,
26.5 KB gzip, y verificados contra dos apps React 19 reales — el playground y un
portfolio con styled-components. El ciclo completo de comentarios está probado
punta a punta: dejar uno en el navegador, leerlo desde una instancia de Claude
Code por MCP, resolverlo, y ver el pin desaparecer de la página.

Pendientes: el CLI de instalación y la landing.
