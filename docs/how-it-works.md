# Cómo funciona local-toolbar

> **Estado.** El core, la extensión y el puente están implementados y verificados
> contra una app React 19 real: 884 tests en verde, typecheck limpio, y
> comprobación manual en browser de que el texto copiado apunta a la línea
> correcta. Lo que falta son el CLI de instalación y la landing.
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

## El motor de medición

Todo lo que mide algo — el box model de `M`, el contraste del panel de
inspección, el "fuera de escala" del audit de layout — pasa por el mismo
puñado de módulos en `packages/core/src/measure/`. El más interesante de
todos no mide nada: indexa.

### El índice de tokens

`readTokens` recorre cada hoja de estilo de la página — las reglas mismas, no
`getComputedStyle` — y arma un mapa en las dos direcciones:

```ts
byName:  Map<'--space-3', '24px'>
byValue: Map<'24px', ['--space-3', '--gap-md']>
```

La dirección que importa es la segunda, y hay una asimetría real detrás:
`getComputedStyle` contesta "¿cuánto vale `--space-3` acá?" — perfecto si ya
sabés qué token buscar. Pero la pregunta que hace un auditor es la contraria:
"esto mide 24px, ¿existe un token que valga 24px, o lo escribió alguien a
mano?" — y `getComputedStyle` no tiene forma de contestar eso, porque un
elemento sin ningún `var()` en su cascada nunca menciona `--space-3` en
ningún lado que `getComputedStyle` pueda mirar. Sólo recorriendo las reglas
se sabe que `--space-3` *existe*, no sólo cuánto vale — que es exactamente la
pregunta detrás de "¿es un token, o lo tipeó alguien?".

Por eso el índice lee cada `CSSStyleRule` a mano, junta cada declaración
`--*` con su valor normalizado, y arma `byValue` como el reverso de `byName`.
Una hoja cross-origin tira al leer `cssRules` — se descarta en silencio y el
índice queda con menos tokens conocidos, nunca roto: un overlay de desarrollo
que tirara la página abajo por una hoja de Google Fonts sería peor que uno
que mide un poco menos.

Ese único índice alimenta tres lecturas distintas:

- **El audit de layout** lo usa para "fuera de escala", pero sólo después de
  preguntar otra cosa primero: qué declaró la página para ese borde *en ese
  elemento*. Si no declaró nada, el valor lo puso el browser — el `40px` de una
  lista, el `6px` de un `<button>` — y no hay nada que un agente pueda editar
  ahí. Si la declaración que ganó la cascada nombra un token, el valor salió de
  la escala por construcción, cualquiera sea el número: así es como una escala
  *generada* deja de ser un punto ciego. Tailwind v4 declara un solo
  `--spacing: 0.25rem` y escribe cada utilidad como `calc(var(--spacing) * 4)`,
  y no existe ningún `--space-4` al que 16px pueda corresponder — pero la
  declaración nombra `--spacing`, así que no hay nada que reportar, y un
  `p-[13px]` de la misma página sigue cayendo porque su declaración no nombra
  nada. Recién ahí, sobre un literal, se le pregunta a `byValue`.
- **El audit de tipografía** lo usa para "tamaño sin token", que es más sutil:
  un `font-size` cuyo valor literal sí está en `byValue`, pero la declaración
  que ganó la cascada no llegó a él a través de `var()`. Distinguir "usa el
  token" de "casualmente escribió el mismo número" exige simular qué regla
  gana — especificidad, orden, `!important` — y fijarse si esa regla nombraba
  un token o no; sólo cuando perdió esa carrera contra un literal vale la pena
  preguntarle al índice si el número tiene nombre. Y hay un tercer estado, que
  es el que más ruido hacía: que *nadie* haya declarado el tamaño en ese
  elemento. Un párrafo que hereda 16px del documento no tiene ninguna
  declaración propia, así que `16px debería ser var(--text-base)` era cierto e
  inútil — el agente iba a buscar una declaración que no existe. Esa es la misma
  pregunta que hace el audit de layout, y la contesta el mismo código.
- **El panel de inspección** (`T`) lo usa para mostrar, al lado de cada valor,
  el token que lo explica si hay uno — la misma pregunta, para un humano en
  vez de un auditor. Su lectura de contraste tiene la misma disciplina de no
  afirmar lo que no puede saber: cuando lo que hay detrás del texto es
  un gradiente o una imagen, no da ratio y dice por qué. Antes caía al blanco
  que un browser pinta bajo un documento sin estilo, y un texto blanco sobre un
  hero con gradiente salía como `#ffffff sobre #ffffff (1:1)`, crítico — un fallo
  que no existe en ninguna parte de la página.

### Geometría compartida

`relate(a, b)` es el otro primitivo que se reutiliza en varios lugares: dado
un par de rects, devuelve el gap entre ellos en el eje en que no se
superponen, y qué bordes casi alinean (`left`, `right`, `center-x`, `top`,
`bottom`, `center-y`) dentro de una tolerancia — 4px por default. El modo
medición, `measure_gap` y el chequeo de alineación del audit de layout (que le
pasa ese mismo 4px de forma explícita, como su propio umbral de "casi") corren
la misma función en vez de tener cada uno su propia noción de "cerca". Las
guías son la excepción: snappean y miden el desvío con su propia lógica
(`SNAP_DISTANCE`, `OFFSET_TOLERANCE` en `measure/guides.ts`), portada de
mesurer en vez de construida sobre `relate`.

---

## La cola de solicitudes

Los comentarios ya tenían un canal browser → agente. Esto es el mismo canal
al revés: un agente encola una pregunta — "corré el audit", "medí el gap
entre estos dos selectores" — y una pestaña real la contesta.

```
MCP tool (run_audit, inspect_element, measure_gap)
  → apps/bridge/src/requests.js    encola { id, origin, url?, kind, params }
  → poll cada 2s desde el browser  reclama lo que sea para su origin y su documento
  → executeRequest (core)          corre contra el DOM vivo
  → PUT /results                   el daemon despierta al que esperaba
  → MCP tool call resuelve
```

El poll es el mismo que ya usaban las resoluciones de comentarios — un
segundo tipo de pregunta en la misma ronda de dos segundos, no un loop nuevo.
Cada request vive en un `Map` en memoria con tres estados (`claimed`,
`settled`, ninguno de los dos todavía) y un tope de 500: sin eso, un agente
que encola y nunca espera la respuesta — o que se cae entre las dos cosas —
deja una entrada por el resto de la vida del proceso. Cuando el tope se alcanza
lo que se descarta es la entrada más vieja **sin contestar**, no la más vieja: una
entrada `settled` es una respuesta que el browser ya fue y produjo y que un
`await` está por levantar, y tirarla obligaba a ese caller a esperar todo su
timeout para que le dijeran que nadie contestó un trabajo que sí se había hecho.

**Un origin no es un documento.** Con `/` y `/checkout` abiertas y las dos
visibles, la solicitud se la llevaba la pestaña cuyo timer de 2s disparara
primero: esa consultaba el selector, caminaba un fiber, y devolvía un
componentName y un `file:line` con toda confianza calculados sobre la ruta
equivocada, mientras `claimed` impedía que la pestaña correcta la viera alguna
vez. Se cierra por los dos lados. Toda respuesta nombra el documento que la
produjo — también las que fallan, porque *qué* documento no encontró el selector
es justamente la pregunta ahí —, y las tres herramientas aceptan un `url`
opcional que el daemon usa como filtro al momento de reclamar: una solicitud
dirigida se entrega sólo a un poll que nombre un documento que coincida. Compara
origin y path, ignorando query, fragmento y barra final — un agente que nombra
una ruta que leyó en el código tiene que llegar igual a la pestaña que el humano
tiene abierta. Un poll que no nombra ningún documento no puede llevarse una
solicitud dirigida: no hay nada que comparar, y entregarla sobre esa base es
exactamente la respuesta silenciosamente equivocada que se está cerrando.

**El límite honesto.** El agente opera sobre pestañas que el humano ya tiene
abiertas. No puede navegar, no puede abrir una página — sólo puede preguntar
y esperar a que algo del otro lado conteste. Si nadie está mirando esa URL en
ese momento, la solicitud se cae por timeout. Es el precio de vivir en el
browser del usuario en vez de en uno headless, y es el precio correcto: la
alternativa es un segundo navegador que nadie audita corriendo por su cuenta.

Ese timeout, además, tiene dos lecturas distintas y el bridge las separa en
vez de devolver un `null` genérico: si ninguna pestaña reclamó la solicitud en
15 segundos, el mensaje dice que no hay pestaña abierta ahí — nombrando el `url`
si la llamada pidió uno, y el origin si no, porque decirle a un agente que abra el
origin cuando lo que nadie tenía abierto era una ruta lo manda a abrir la página
equivocada. Si una pestaña la reclamó pero el trabajo real (un audit sobre una
página pesada, la resolución de un fiber) no terminó a tiempo, el mensaje dice
que espere y vuelva a preguntar. Confundir esas dos cosas fue un bug real
(`9a78fa3`): una pestaña abierta y trabajando de más terminaba reportada como
"no hay pestaña", que un agente lee y actúa mal — abriendo una página que ya
estaba abierta.

**Qué prende el canal.** La pestaña abierta alcanza, pero no de arranque: el
browser no pregunta nada hasta saber que hay un daemon del otro lado. Cuando
tiene comentarios para empujar, el push que aterriza es esa prueba. Cuando no
tiene ninguno — la mayoría de las páginas —, un push vacío no prueba nada, así
que la ronda lo averigua sola con un `GET /health`, espaciado con el mismo
backoff que un push fallido (2s, 4s, 8s… hasta 30s) para no golpear un puerto
vacío por el resto de la vida de la pestaña. En cuanto contesta, la ronda
empieza a reclamar. No hay que dejar un comentario primero: eso fue una
limitación real de `held` en `comments/transport.ts`, no lo es más.

**Por qué el origin del request no es el del comentario.** El storage de la
extensión no está scopeado por origin, así que una sola pestaña puede estar
sosteniendo comentarios de `:3000`, `:5173` y `:8000` a la vez. Los acks se
piden por cada uno de esos origins, y está bien: un ack contesta por un
comentario que alguien empujó, sin importar desde qué puerto. Los requests no
se pueden tratar igual — `run_audit` corre contra *este* DOM y ningún otro —,
así que se reclaman sólo para `location.origin`, siempre. Reclamarlos por
origin sostenido fue un bug real: una pestaña en `:3000` podía agarrar un audit
encolado para `:5173`, correrlo sobre su propia página y devolverlo como
respuesta — `file:line` con toda confianza, calculado sobre la aplicación
equivocada, para un agente que después edita código con eso.

**Y por qué eso no alcanzaba.** Esa mitad la cumple el código que escribimos
nosotros. El daemon no preguntaba nada: `GET /requests?origin=X` no comparaba `X`
con nada y `PUT /results` no recibía origin en absoluto, así que cualquier otra
página en loopback —Storybook, un servidor de docs, el Vite de otro proyecto—
podía reclamar la solicitud encolada para `:5173` y contestarla con una medición
inventada, y el agente iba a editar el `file:line` que viniera en ella. Eso no es
una negación de servicio: es divulgación y falsificación. Ahora el daemon compara
el header `Origin` —que lo estampa el browser y el script de la página no puede
falsificar, y que todo `fetch` lleva, así que un pedido `same-site` sin `Origin`
es un subrecurso y no un fetch, y falla la comparación en vez de saltearla. Dos
llamadores no tienen `Origin` y se confían igual, cada uno por su razón: sin
`Sec-Fetch-Site` no hay browser del otro lado —el `fetch` del propio proceso MCP,
curl—, y `none` es el service worker de la extensión, que el script de la página
no puede fingir porque un browser sólo pone `none` en un pedido que ningún
documento inició. La disciplina de la extensión se mueve entonces a donde el
origin sí se puede saber: el worker toma el del `sender` —la versión del browser
sobre el frame que mandó el mensaje— y lo estampa sobre el `payload.origin` que
le pasó el mundo de la página.

**Y si el daemon se va.** La primera ronda que no lo alcanza apaga el flag y
vuelve a entrar al mismo backoff, en lugar de seguir preguntando cada dos
segundos hasta que alguien cierre la pestaña. Si el daemon vuelve, la siguiente
sonda lo encuentra y el canal se reanuda solo.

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
| `Alt` + `↑` / `↓` | Lo mismo, sin soltar Alt: las distancias siguen a la vista |
| `⌘C` / `Ctrl+C` | Copiar el contexto |
| `⌘⇧C` / `Ctrl+Shift+C` | Copiar los hallazgos del último audit |
| `Shift` + click | Agregar o quitar de la multi-selección |
| Click | Abrir en el editor |
| `A` | Audit de accesibilidad, layout y tipografía |
| `C` | Modo comentarios |
| `F` | Alternar freeze |
| `G` | Guías — `Backspace` borra las seleccionadas |
| `M` | Modo medición |
| `O` | Panel de Open Graph |
| `P` | Cuentagotas |
| `R` | Reglas |
| `S` | Captura de una región |
| `T` | Panel de inspección |
| `X` | Rayos X |
| `⌘K` / `Ctrl+K` / `?` | Paleta de comandos |
| `⌘.` / `Ctrl+.` | Esconder el chrome sin desactivar nada |
| `Alt+Shift+L` | Volver a habilitar la toolbar en este origin |
| `Escape` | Cerrar el panel, deshacer el comentario, o desactivar |

Las letras son teclas peladas a propósito, y con una regla detrás: **cualquier
combinación con ⌘ o Ctrl pasa de largo.** Sin eso el switch leía ⌘R como `r` y
alternaba las reglas en vez de recargar el dev server, y ⌘S armaba una captura de
región en vez de guardar — ocho teclas, entre ellas las dos que un desarrollador
aprieta más. Alt es la única excepción y sólo para las flechas: los aceleradores
que esa regla protege son ⌘ en macOS, así que Alt+flecha no es el atajo de nadie
más, y `Alt` sostenido es parte del vocabulario de esta herramienta —muestra la
distancia entre la selección y el hover—, así que subir por el árbol mirando
distancias es un flujo real. Alt con una *letra* sigue vetado: es mucho más
probable que sea un atajo de la app de abajo.

---

## Peso

Medido con esbuild sobre el bundle real (`pnpm --filter local-toolbar size`):

```
bundle: 148.0 KB raw, 49.9 KB gzip (budget 52.0 KB)
```

**49.9 KB gzip**, contra un presupuesto derivado de medir Solid (4.5 KB) y bippy
(8.4 KB) por separado. El script falla el build si se pasa.

El presupuesto está en **52 KB**. Subió dos veces y por razones distintas: a 48 KB
para dejarle lugar a los cinco instrumentos de la Fase 4, que ya aterrizaron, y de
ahí a 52 KB para pagar una ronda de correcciones sobre código ya escrito. El
argumento completo de esa segunda suba está en el comentario de
`scripts/check-bundle-size.mjs` y no se repite acá; lo que sí conviene repetir es
su conclusión, porque es la que gobierna la próxima vez: **el siguiente aumento no
es un número, es el subproyecto de carga bajo demanda.** Cuánto queda libre hoy es
una medición, no un número para citar de acá — corré el script.

Sigue siendo un número que puede fallar el build, no una formalidad: se movió
porque el bundle es exclusivo de desarrollo por la premisa central del proyecto
—no hay "activar en producción"— y porque el único lugar donde ese peso importa es
la extensión de browser, cuyos `host_permissions` en
`apps/extension/manifest.json` son `localhost` y `127.0.0.1` únicamente. No
inyecta nada en sitios de terceros; son los propios dev servers del usuario, y un
bundle de este orden por loopback cuesta del orden del milisegundo. Cargar los
instrumentos bajo demanda en lugar de subir el techo no
es una opción disponible hoy: el build es un IIFE sin code splitting (así lo
documenta el propio comentario sobre `axe-core` en `scripts/build.mjs`), y
hacerlo para los módulos propios implicaría cambiar el formato de build, sumar
`web_accessible_resources` al manifest de la extensión y resolver URLs de chunk
en tres contextos de carga distintos. Eso es un subproyecto, no un ajuste.

---

## Verificación

Lo que se ejecutó, y su resultado.

**884 tests** (12 en tokens, 707 en core, 129 en el puente, 36 en la extensión),
typecheck limpio en los cuatro paquetes. La lógica difícil —resolución con
cancelación, filtrado de nombres, clasificación de rutas, formato— se testea en
jsdom sin montar UI.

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
