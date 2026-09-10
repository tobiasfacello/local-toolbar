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
| `M` | Alternar el modo medición |
| `Alt` (sostenido) | Mostrar la distancia entre la selección y el hover |
| `G` | Alternar las guías |
| `R` | Alternar las reglas |
| `X` | Alternar el x-ray |
| `T` | Alternar el panel de inspección del elemento |
| `P` | Abrir el selector de color |
| `S` | Alternar la captura de región |
| `A` | Correr el audit (accesibilidad, layout y tipografía) |
| `⌘⇧C` | Copiar los hallazgos del audit |
| `C` | Modo comentario |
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

## Medición

<kbd>M</kbd> dibuja el box model del elemento bajo el mouse — margin, border y
padding como bandas superpuestas — y, con <kbd>Alt</kbd> sostenido, la
distancia hasta la selección. El resto de los instrumentos comparten el mismo
motor (`packages/core/src/measure/`), pero cada uno mira algo distinto:

| Tecla | Instrumento | Qué mide |
|---|---|---|
| `M` | Medir | Box model del hover, y el gap hasta la selección con `Alt` sostenido |
| `G` | Guías | Líneas que se arrastran y snappean a los bordes de otros elementos a 10px. "Copiar la guía" arma un reporte de qué elementos alinean y cuánto se pasan los que no |
| `R` | Reglas | Bandas de píxeles en los bordes del viewport: marca cada 10px, número cada 100 |
| `X` | X-ray | Contorno de la estructura del DOM, dibujado en canvas — ver el detalle abajo |
| `T` | Panel de inspección | Box model, tipografía y color del elemento en hover, con su contraste WCAG (4.5:1 AA, 7:1 AAA) contra el fondo |
| `P` | Selector de color | Muestrea un píxel de pantalla con el `EyeDropper` nativo — sin polyfill, porque nada fuera del navegador ve lo que compone. Firefox y Safari se quedan sin él |
| `S` | Captura de región | Recorta una zona arbitraria con `captureVisibleTab`, igual que el screenshot de un comentario — sólo la extensión puede |

Todos necesitan el inspector encendido (`Alt+A`): sin hover no hay nada que
medir. `P` también, aunque muestree la pantalla y no un elemento — la tecla es
una letra sola y el overlay se inyecta en todas las páginas, así que un `p`
suelto abría el selector a pantalla completa en una página que nadie estaba
inspeccionando. Desde el command palette sigue disponible sin el inspector: ahí
la invocación es explícita.

El x-ray tiene una consecuencia que conviene saber de antemano: dibuja sobre su
propio canvas, no inyecta un `<style>` en la página, así que sus contornos no
respetan el clipping del layout. Un elemento que está dentro de un
`overflow: hidden` aparece contorneado completo, incluso la parte que la página
no muestra. Es el precio de no tocar el documento del host, y es el precio
correcto: un `outline !important` sobre cada elemento cambia el layout que
estás tratando de mirar.

## Audit

<kbd>A</kbd> corre tres auditores contra la página y junta los hallazgos en un
solo panel: accesibilidad, layout y tipografía. Ninguno inventa un umbral
donde ya existe uno mejor, y donde sí lo inventan, la razón es siempre la
misma: separar el error de tipeo de la decisión de diseño.

**Accesibilidad** es axe-core corriendo las reglas WCAG 2.0 y 2.1, A y AA
(`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`). El contraste mínimo, los roles
ARIA esperados, todo eso ya lo decidió el estándar — este auditor no agrega
criterio propio, sólo lo corre contra el DOM real con `elementRef: true` para
que cada hallazgo apunte a un nodo vivo, no a un selector que pudo cambiar.

**Layout** compara hermanos dentro de cada contenedor, ignorando los menores a
8×8px — un separador de un píxel no es un elemento que deba alinear con nada:

- *Alineación por poco.* Dos hermanos que casi comparten un borde (o el
  centro de un eje) pero no exactamente. Menos de 0.5px es redondeo de un
  transform o de un flex distribuido — nadie lo tipeó, nadie lo puede
  arreglar. Más de 4px ya no es un "casi": están en otro lugar a propósito. El
  hallazgo vive en esa ventana angosta del medio.
- *Gap inconsistente.* Mide la separación entre cada par de hermanos
  consecutivos y toma el valor más repetido como lo esperado — la moda, no el
  promedio, porque un solo gap equivocado arrastra un promedio y entonces
  todos parecen mal. Un gap que difiere del esperado por menos de 8px se
  marca; por 8px o más, no. 22px al lado de 24px casi seguro nadie lo eligió
  así; 16px al lado de 48px es exactamente lo que alguien quiso — y el
  auditor sólo mira el primer caso. Esa contención es lo que lo mantiene útil
  en vez de ruido que se apaga la primera semana. No corre en contenedores con
  `justify-content: space-between/around/evenly`: ahí lo disparejo es el
  diseño. Necesita al menos tres hermanos y un patrón repetido para tener algo
  contra qué comparar.
- *Fuera de escala.* Un `padding` o `margin` que no corresponde a ningún
  token declarado en las hojas de estilo de la página — el mismo índice que
  usa el panel de inspección (ver [Cómo
  funciona](docs/how-it-works.md#el-motor-de-medición)). Si la página no
  declara ningún custom property, el chequeo no corre: sin escala no hay nada
  de qué estar fuera.

**Tipografía** hace el mismo tipo de distinción, sobre `font-size` y
`font-family`:

- *Choque de tamaños.* Ordena todos los tamaños en uso y marca los pares a
  2px o menos de distancia — una diferencia que a simple vista no se
  distingue, así que uno de los dos probablemente quiso ser el otro.
- *Demasiadas familias.* Más de 3 familias tipográficas distintas ya no es un
  sistema tipográfico, es una acumulación.
- *Tamaño sin token.* Un `font-size` escrito a mano que coincide con el valor
  exacto de un token ya declarado. Funciona igual hoy, pero un cambio futuro
  al token no va a alcanzar a este elemento.

## Open Graph

<kbd>O</kbd> lee los meta tags de la página y arma la tarjeta como la vería
Slack o X, recortada a 1.91:1 igual que ellos. Los problemas salen por el mismo
store que el audit, así que <kbd>⌘⇧C</kbd> los copia en el formato que tu
agente ya sabe leer.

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

Expone tres herramientas para comentarios: `list_comments`, `get_comment` y
`resolve_comment`. Cuando el agente resuelve uno, el pin desaparece de la
página en el próximo sync — el navegador sigue siendo la fuente de verdad y
aprende la resolución por la respuesta del sync.

Hay cuatro herramientas más, para preguntarle cosas a la página en vez de
esperar a que alguien deje un comentario:

- **`run_audit`** corre los tres auditores de arriba contra una pestaña
  abierta en ese origin y devuelve los hallazgos.
- **`list_findings`** relee el resultado del último `run_audit` para ese
  origin sin volver a tocar el navegador — y dice explícitamente que no corrió
  ninguno todavía en vez de reportar una página limpia.
- **`inspect_element`** es el panel de inspección (`T`) por selector CSS en
  vez de por hover: box model, tipografía, color y ubicación en el código de
  un elemento.
- **`measure_gap`** es lo mismo que `inspect_element`, más el gap — eje y
  distancia en píxeles — hasta un segundo selector.

Las cuatro viajan por el mismo canal que las resoluciones de comentarios: la
pestaña tiene que estar abierta en ese origin ahora mismo, porque el agente no
puede navegar ni abrir una — ver [la cola de
solicitudes](docs/how-it-works.md#la-cola-de-solicitudes) para la limitación
completa.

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
mapeo DOM → source, los tres problemas difíciles del sistema (la carrera del
hover, el aislamiento del overlay, y por qué ningún color sólido sirve para el
highlight), el motor de medición y su índice de tokens, y la cola de
solicitudes que le da a un agente acceso a una pestaña real.

## Estado

El core, la extensión y el puente funcionan: 884 tests, typecheck limpio,
49.9 KB gzip, y verificados contra dos apps React 19 reales — el playground y un
portfolio con styled-components. El ciclo completo de comentarios está probado
punta a punta: dejar uno en el navegador, leerlo desde una instancia de Claude
Code por MCP, resolverlo, y ver el pin desaparecer de la página.

Pendientes: el CLI de instalación y la landing.
