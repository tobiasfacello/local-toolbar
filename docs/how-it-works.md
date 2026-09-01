# Cómo funciona local-toolbar

> **Estado.** El core está implementado y verificado contra una app React 19
> real: 80 tests unitarios en verde, typecheck limpio, y comprobación manual en
> browser de que el texto copiado apunta a la línea correcta. Lo que falta son
> los sub-proyectos 3, 4 y 5 (CLI, extensión, landing).
>
> Toda medición de este documento es reproducible; cada afirmación sobre React o
> bippy está verificada contra código, no recordada.

---

## En una frase

Hacés hover sobre cualquier elemento de tu app corriendo en desarrollo, apretás
`⌘C`, y al portapapeles va el elemento junto con el componente React que lo
creó y su ubicación exacta en el código:

```txt
[<a class="ml-auto inline-block text-sm" href="#">Forgot your password?</a> in LoginForm (at components/login-form.tsx:46:19)]
```

Eso se pega en un agente, que ahora sabe exactamente qué archivo abrir y qué
línea tocar, en vez de tener que adivinar a partir de una descripción en prosa.

---

## Por qué es difícil

La parte visible — dibujar un rectángulo alrededor de lo que apuntás — es la
fácil. El problema real es el mapeo inverso:

> Dado un nodo del DOM, ¿qué componente React lo creó, y en qué línea de qué archivo?

Ese mapeo no existe en el DOM. Un `<a>` no sabe nada de `LoginForm`. La
información vive dentro del **fiber tree** de React, una estructura interna que
React no expone públicamente. Hay que entrar por la puerta de servicio.

### La puerta de servicio

React expone un objeto global, `__REACT_DEVTOOLS_GLOBAL_HOOK__`, que existe para
que React DevTools pueda inspeccionar el árbol. Si ese objeto está presente
**antes de que React monte**, React se registra ahí. `bippy` se instala en ese
hook y así obtiene acceso al fiber tree.

De ahí viene la restricción de integración más importante del sistema:

> **El core tiene que cargarse antes que el bundle de tu app.** Si React ya
> montó, la instrumentación no toma. No falla ruidosamente: simplemente no
> encuentra nada. Por eso el core detecta la situación y avisa en consola.

En Vite eso significa un `import` al tope del entry. En Next, un
`<Script strategy="beforeInteractive">`.

### Por qué la ubicación en el código es todavía más difícil

Tener el fiber te da el *nombre* del componente. La *ubicación* es otra historia,
y cambió entre versiones de React:

| React | Dónde vive la ubicación |
|---|---|
| ≤ 18 | `fiber._debugSource`, poblado por el transform de JSX en modo desarrollo |
| 19 | `_debugSource` fue **removido**. Existe `_debugStack`: un `Error` capturado en el sitio de creación del JSX, cuyo stack hay que parsear |

Y cuando el stack apunta a un bundle, hay que **simbolicarlo**: bajar el source
map y traducir `chunk.js:1:48213` a `components/login-form.tsx:46:19`.

Eso implica red. Que implica asincronía. Que implica carreras. Volvemos a esto
más abajo, porque es la decisión de diseño más importante del sistema.

---

## Anatomía de un grab

Qué pasa, en orden, desde que movés el mouse hasta que tenés el texto.

### 1. Del punto al elemento

```
pointermove (x, y)  →  hit-test.ts
```

`document.elementsFromPoint(x, y)` devuelve **todos** los elementos bajo el
cursor, del más alto al más bajo. Se usa el plural y no `elementFromPoint` por
una razón concreta: el overlay se dibuja encima de la página, así que el
elemento más alto sería el overlay mismo. Se recorre la pila y se descarta todo
lo que pertenezca al shadow host.

### 2. Del elemento al fiber

```
elemento  →  fiber.ts  →  getFiberFromHostInstance(element)
```

React guarda una referencia al fiber en el nodo del DOM, bajo una clave con
sufijo aleatorio (`__reactFiber$abc123`). `bippy` encapsula ese detalle.

Si no hay fiber, el elemento no lo renderizó React: puede ser HTML estático, o
un Server Component sin representación en el cliente. El sistema **degrada**:
copia el elemento sin cadena de componentes, y lo dice en el label. Nunca
inventa un componente ni falla en silencio.

### 3. Del fiber al nombre del componente

```
fiber  →  subir por .return  →  primer nombre útil
```

El fiber del `<a>` es un *host fiber* y no tiene nombre de componente. Se sube
por la cadena `.return` hasta encontrar un fiber compositivo con un nombre
**útil**, donde útil excluye:

- Elementos host en minúscula: `div`, `span`, `form`.
- Internos de React: `Fragment`, `Suspense`, `StrictMode`, `Provider`, `Consumer`.
- Wrappers decorados: `ForwardRef(Button)`, `Memo(List)`.

Sin ese filtro el label diría `Memo(ForwardRef(Anonymous))`, que es
técnicamente correcto y prácticamente inútil.

### 4. Del fiber a la ubicación — acá empieza lo asíncrono

```ts
getSource(fiber)     → Promise<FiberSource | null>
getOwnerStack(fiber) → Promise<StackFrame[]>
```

Ambas son **promesas**, y aceptan un `fetchFn` porque pueden bajar source maps.
`getSource` intenta, en orden: `_debugSource` (React ≤18) → el `_debugStack`
propio (React 19) → el `_debugStack` de un hijo → re-invocar el componente con
un dispatcher que tira, para capturar el stack.

Sí: React 19 te obliga a *ejecutar el componente y provocar un error* para
averiguar en qué línea está. Es tan frágil como suena, y es exactamente la clase
de cosa por la que se usa bippy en vez de reimplementarlo.

### 5. Owner chain, no render tree

Hay dos cadenas distintas hacia arriba, y elegir mal arruina el output:

| Cadena | Devuelve |
|---|---|
| `.return` (render tree) | **Todos** los ancestros, wrappers incluidos |
| `_debugOwner` (owner chain) | Sólo los que **crearon** el JSX |

Se usa `_debugOwner`. **Esto no es teórico: fue el primer bug real del
proyecto.** La implementación inicial subía por `.return`, y contra el fixture
copió esto:

```txt
[<a ...>Forgot your password?</a> in Panel (at App.tsx:27:4)]
```

`Panel` es un wrapper que sólo hace `return <section>{children}</section>`. Es
ancestro del `<a>` en el render tree, pero no contiene ninguna línea que el
usuario quiera editar — el `<a>` está escrito dentro de `LoginForm`. Un agente
que reciba "Panel" abre el archivo equivocado.

Corregido, el mismo hover devuelve:

```txt
[<a ...>Forgot your password?</a> in LoginForm (at App.tsx:27:4)]
```

Queda un fallback a `.return` para builds de producción y React &lt;18 sin el
transform de JSX, donde la información de owner no existe.

### 5b. Cuando el source apunta a una librería

Hay un caso que rompe la premisa de `getSource`: **librerías que construyen el
elemento host por vos**. styled-components es el ejemplo canónico. El sitio de
creación del JSX queda dentro del bundle de la librería:

```txt
in Profile (at node_modules/.vite/deps/styled-components.js:1273:180)
```

Técnicamente correcto, prácticamente inútil: ese archivo no se puede editar y la
línea no significa nada entre rebuilds. Mirando el owner stack crudo se ve el
patrón:

```
frame 0:  styled-components.js:1273:180                    ← lo que devuelve getSource
frame 1:  /src/components/interior/ScrollSpy/index.tsx:102 ← lo que el usuario quiere
```

Por eso el source pasa por un filtro: si no es código de la app, se usa el
primer frame del owner stack que sí lo sea. Sin esto, el overlay es inservible
en cualquier proyecto que use CSS-in-JS.

**Limitación conocida:** la simbolicación por source map a veces devuelve el
basename (`index.tsx:20`) en lugar de la ruta completa. En proyectos con un
`index.tsx` por componente eso es ambiguo. La línea es correcta; falta el
directorio.

### 6. Filtrado de rutas

Los frames que sobreviven se clasifican:

- `app` — tu código. Se muestra.
- `dependency` — `node_modules/`. Se descarta: no vas a editar React Router.
- `generated` — `.vite/deps/`, `/_next/static/chunks/`, `assets/index-a1b2c3d4.js`.
  Se descarta: los números de línea de un bundle no significan nada.

Las rutas también se normalizan: Vite les cuelga query strings de cache-busting
(`?t=1699999999`) y un prefijo `/@fs/`. Ambos rompen el "pegá esto en tu editor".

### 7. Al portapapeles

`formatContext` arma el string final. Si el elemento es hermano dentro de un
`.map()`, se agrega su `key` — porque todos los hermanos comparten la misma
línea de JSX y sin la key son indistinguibles:

```txt
[<li class="item">Second item</li> in ListItem (key="b") (at src/App.tsx:12:5)]
```

`navigator.clipboard.writeText` es el camino principal. Falla sin contexto
seguro — típico en un dev server accedido por IP de LAN sobre http. El fallback
es `document.execCommand("copy")` sobre un textarea temporal; si eso también
falla, se muestra el texto para copiar a mano. Nunca un fallo silencioso:
apretaste una tecla y esperás que pase algo.

---

## Los tres problemas difíciles

### 1. La carrera del hover

Este es **el** bug del sistema, y determina la arquitectura.

El hover cambia en milisegundos. Resolver un source puede tardar cientos, porque
puede incluir un fetch de source map. Sin protección, esta secuencia es
inevitable:

```
t=0    hover sobre A  →  arranca resolución de A
t=50   hover sobre B  →  arranca resolución de B
t=120  resuelve B     →  el label muestra B     ✓
t=300  resuelve A     →  el label muestra A     ✗  pero el mouse está sobre B
```

El resultado es peor que un label vacío: el usuario ve un source que parece
válido, copia, y le pasa a su agente la ubicación de un elemento equivocado.
Nada en la salida delata el error.

**La solución** es un token de generación. Cada resolución se numera al arrancar;
al aterrizar, compara su número con el vigente. Si no coincide, se descarta en
vez de escribir en el store.

```ts
const token = ++generation;
// ... await ...
if (token !== generation) return null;  // superada; descartar
```

Consecuencia: `⌘C` nunca copia un contexto a medio resolver. Si copiás antes de
que aterrice, la acción espera.

### 2. El overlay no puede tocar la página

El core se inyecta en apps que no controla. Dos direcciones de contaminación:

- **Hacia afuera:** un estilo del overlay que se filtre y rompa el layout del host.
- **Hacia adentro:** un `* { box-sizing: border-box }` del host que deforme el overlay.

Se resuelve con un **shadow root en modo `closed`** y `all: initial` en `:host`.
Modo cerrado significa que el host ni siquiera puede alcanzar el contenido vía
`element.shadowRoot`.

Esto tiene un efecto lateral que decidió otra cosa: **`@font-face` no funciona
dentro de shadow DOM.** Las font faces se declaran en el documento principal.
Embeber la fuente del design system habría exigido inyectar en `document.head`,
contaminando el host — justo lo que el shadow DOM evita. Sumado a que la fuente
pesa 28.4 KB gzip (el 69% del peso de dependencias), se decidió no embeberla:
se nombra primero en el stack y se usa si el host ya la tiene.

### 3. El highlight tiene que verse sobre un fondo desconocido

El overlay dibuja sobre UI cuyos colores no puede conocer. Se midió el contraste
WCAG de cada color candidato contra blanco, near-white, gris medio, near-black y
negro:

| Color | Peor caso |
|---|---|
| `--accent` de portfolio (dark) | 1.23:1 |
| `--accent` de portfolio (light) | 1.90:1 |
| El magenta de react-grab | 1.05:1 |
| Candidato hue-72 saturado | 1.26:1 |

**Ningún color sólido llega a 3:1 en el peor caso** — tampoco el del original.
El problema no era elegir mejor color: era depender de un color.

La solución es dibujar tres anillos concéntricos — halo oscuro, color de
selección, halo claro. Sea cual sea el fondo, uno de los dos halos contrasta:

```
peor caso garantizado: 5.32:1
```

Liberado de tener que garantizar visibilidad, el color de selección puede
respetar el design system: `#c5c7bc`, el `primary` de la paleta dark de
portfolio (*kangaroo* en los diccionarios de nombres) — tomado tal cual, no un
tono inventado y saturado para la ocasión como el candidato hue-72 de la tabla
de arriba.

Esto está protegido por un test que falla el build si alguien cambia los halos y
el peor caso baja de 4.5:1.

---

## Las piezas

```
bootstrap.ts     monta el shadow host, instala listeners, cablea todo
store.ts         estado reactivo (signals de Solid)

engine/          lógica pura — no sabe nada de renderizado
  hit-test.ts    punto del viewport → elemento
  fiber.ts       elemento → fiber (única frontera con bippy)
  names.ts       qué nombre de componente es señal y cuál es ruido
  paths.ts       app vs dependencia vs bundle
  preview.ts     elemento → tag abreviado
  format.ts      contexto → texto copiable
  context.ts     orquestación async con cancelación  ← el corazón
  tree-cursor.ts navegación ↑↓

actions/         efectos — reciben datos ya resueltos
  copy.ts        portapapeles con degradación en cascada
  open-file.ts   abrir en el editor
  freeze.ts      captura de eventos

ui/              chrome
  draw.ts        el doble halo
  overlay-view.ts canvas, label y toolbar
  styles.ts      el CSS del shadow root
```

**Los límites importan.** `engine/` no importa nada de `ui/` y se testea en jsdom
sin montar nada. `ui/` lee del store y jamás toca un fiber. `actions/` recibe
datos resueltos, nunca elementos crudos. El store es el único punto de
acoplamiento.

No es purismo: `engine/context.ts` concentra la dificultad real y va a crecer.
Mantenerlo libre de dependencias de UI es lo que permite testearlo a fondo.

### Solid sin JSX

El chrome usa los signals de Solid — el estado del overlay es genuinamente
reactivo — pero escribe al DOM directamente en vez de pasar por JSX.

El motivo es concreto: el core se consume desde source dentro de apps React, y
compilar dos dialectos de JSX en el mismo pipeline de Vite (el React del host y
el Solid del overlay) exige coordinar `include`/`exclude` en ambos plugins. Es
frágil y se rompe apenas alguien mueve un archivo. El chrome son tres elementos;
JSX no compraba nada que justificara ese riesgo.

Lo que sí se conserva es la razón por la que se eligió Solid: `createEffect` se
encarga de que el label siga al elemento, el canvas repinte y la toolbar aparezca
y desaparezca, sin una sola línea de sincronización manual.

### Por qué canvas para el highlight y DOM para el chrome

Con multi-selección, el highlight son N rectángulos que se reposicionan en cada
scroll y resize. Como N divs, eso es N recálculos de layout por frame. En un
canvas es un solo repintado. El label y la toolbar, en cambio, son texto y
botones: DOM, donde el texto se selecciona y los botones son accesibles.

Efecto lateral: el canvas no lee CSS custom properties, así que los tokens
tienen que existir también en JS. Por eso `@local-toolbar/tokens` tiene el TS
como fuente de verdad y genera el CSS, al revés de portfolio.

---

## Las cuatro features

**Navegación con flechas.** El hover casi nunca agarra el nodo exacto: apuntás a
un texto y querés el botón. `↑` sube por el árbol, `↓` vuelve. El cursor guarda
el camino recorrido en vez de adivinar un hijo, así que subir y bajar siempre te
devuelve al punto de partida.

**Abrir en el editor.** Vite y Next exponen `/__open-in-editor`, que respeta el
editor configurado del usuario y no necesita handler del sistema operativo. Es
el camino principal. El fallback es `vscode://file/...`, que funciona sin dev
server pero fija el editor.

**Freeze.** Inspeccionar un dropdown abierto es imposible si moverse lo cierra.
El freeze intercepta en fase de captura los eventos que cierran UI transitoria
(`mouseleave`, `pointerout`, `focusout`) antes de que el host los vea.

Limitación documentada, no escondida: **no congela animaciones CSS, timers ni
`:hover` puro.** Congelar re-renders de React exigiría parchear el dispatcher
interno para bufferear `useState`/`useReducer` — un enfoque que el propio autor
de react-grab documenta como *"inherently fragile and coupled to React
internals"*. Queda como follow-up separado, no como deuda silenciosa.

**Multi-selección.** El store guarda **contextos resueltos**, no elementos. La
diferencia importa: resolver al momento de seleccionar mantiene la copia correcta
aunque el árbol se re-renderice antes de que copies.

---

## Qué no hace, y por qué

| Fuera de v1 | Razón |
|---|---|
| **React Server Components** | No tienen fiber en el cliente. Resolverlos exige simbolicar stack frames del servidor contra un endpoint del dev server — un subsistema aparte. Se degrada explícitamente. |
| **Freeze de re-renders** | Requiere parchear internals de React. Ver arriba. |
| **Edit mode** (panel de prompt al agente) | Alcance de producto, no de motor. |
| **Sistema de plugins** | YAGNI hasta tener un segundo consumidor real. |
| **Selección en escenas three.js** | Nicho. |

---

## Cómo se integra

Hay dos requisitos y están en tensión: cargar **antes que React**, y **no llegar
a producción**.

Un import estático primero cumple el primero y falla el segundo — el bundler lo
incluye aunque el overlay no se monte. Un `if (import.meta.env.DEV) await
import(...)` cumple el segundo y falla el primero: los imports estáticos de ESM
se hoistean, así que `react-dom` se inicializa antes igual. Y el paquete no
puede autodesactivarse en producción, porque se distribuye pre-bundleado y
esbuild ya resolvió `process.env.NODE_ENV` al compilarlo.

**Vite** — un plugin `apply: "serve"` resuelve las dos cosas:

```ts
export const localToolbar = (): Plugin => ({
  name: "local-toolbar",
  apply: "serve", // ausente en `vite build`: el bundle nunca lo referencia
  transformIndexHtml: () => [
    {
      tag: "script",
      attrs: { src: "/@local-toolbar" },
      // Un <script> clásico corre sincrónicamente donde está; los module
      // scripts se difieren al final del parseo. Prependerlo es la única
      // ubicación que le gana a /src/main.tsx de forma confiable.
      injectTo: "head-prepend",
    },
  ],
  configureServer(server) {
    server.middlewares.use("/@local-toolbar", (_req, res) => {
      res.setHeader("Content-Type", "text/javascript");
      createReadStream(BUNDLE_PATH).pipe(res);
    });
  },
});
```

**Next.js (App Router)** — en `app/layout.tsx`, mismo principio:

```tsx
{process.env.NODE_ENV === "development" && (
  <Script src="/local-toolbar.global.js" strategy="beforeInteractive" />
)}
```

Cargar desde el `<head>` implica que `document.body` todavía no existe. El core
lo contempla: instala la instrumentación en el acto y difiere el montaje del DOM
hasta `DOMContentLoaded`. Si aun así llega tarde, el grab sigue funcionando —
el fiber se lee del nodo DOM — pero la resolución de source pierde cobertura, y
el core lo dice en consola.

### Atajos

| Tecla | Acción |
|---|---|
| `Alt+A` | Activar / desactivar el overlay |
| Hover | Seleccionar elemento |
| `↑` / `↓` | Subir / bajar por el árbol de componentes |
| `⌘C` / `Ctrl+C` | Copiar el contexto |
| `Shift` + click | Agregar o quitar de la multi-selección |
| Click | Abrir en el editor |
| `F` | Alternar freeze |
| `Escape` | Desactivar |

---

## Peso

Medido con esbuild sobre el bundle real (`pnpm --filter local-toolbar size`):

```
bundle: 119.8 KB raw, 39.6 KB gzip (budget 48.0 KB)
```

**39.6 KB gzip**, contra un presupuesto derivado de medir Solid (4.5 KB) y bippy
(8.4 KB) por separado. El script falla el build si se pasa.

El presupuesto subió a **48 KB** para dejarle lugar a los cinco instrumentos que
todavía le faltan a la Fase 4. Sigue siendo un número que puede fallar el build,
no una formalidad: se movió porque el bundle es exclusivo de desarrollo por la
premisa central del proyecto —no hay "activar en producción"— y porque el único
lugar donde ese peso importa es la extensión de browser, cuyos
`host_permissions` en `apps/extension/manifest.json` son `localhost` y
`127.0.0.1` únicamente. No inyecta nada en sitios de terceros; son los propios
dev servers del usuario, y 48 KB gzip por loopback son del orden del
milisegundo. Cargar los instrumentos bajo demanda en lugar de subir el techo no
es una opción disponible hoy: el build es un IIFE sin code splitting (así lo
documenta el propio comentario sobre `axe-core` en `scripts/build.mjs`), y
hacerlo para los módulos propios implicaría cambiar el formato de build, sumar
`web_accessible_resources` al manifest de la extensión y resolver URLs de chunk
en tres contextos de carga distintos. Eso es un subproyecto, no un ajuste.

---

## Verificación

Lo que se ejecutó, y su resultado.

**80 tests unitarios** (11 en tokens, 69 en core), typecheck limpio en los tres
paquetes. La lógica difícil —resolución con cancelación, filtrado de nombres,
clasificación de rutas, formato— se testea en jsdom sin montar UI.

**Comprobación en browser** contra el fixture React 19, porque unit tests con
fibers sintéticos no prueban que la resolución funcione contra React real:

| Caso | Resultado |
|---|---|
| Link dentro de un wrapper | `in LoginForm (at App.tsx:27:4)` — la línea exacta del `<a>` |
| Hermano de `.map()` | `in ListItem (key="b") (at App.tsx:12:8)` |
| Otro hermano | `in ListItem (key="c")` — mismo JSX, distinguidos por key |
| `ArrowUp` desde el `<li>` | `<ul> in App (at App.tsx:44:3)` |
| `Escape` | El host vuelve a recibir sus propios clicks |
| Aislamiento | Shadow root cerrado: `host.shadowRoot === null` |

Los dos bugs que esta comprobación encontró —el owner chain y los halos
invertidos— no los habría detectado ninguna cantidad de revisión de código.

---

## Referencias

- Referencia original: [aidenybai/react-grab](https://github.com/aidenybai/react-grab) (MIT)
- Motor de fiber: [bippy](https://github.com/aidenybai/bippy) (MIT)
