# Follow-ups

Known limitations and debt, each with the evidence that established it. Written
down so the next person does not have to re-derive it — several of these were
found the expensive way.

Ordered by area, with consequence noted inside each item rather than implied by
position. If you are picking one thing up, pick up CSS nesting: it is the item
that silently limits how much of the rest is actually reaching real pages.

---

## The auditors

### ~~`offScaleValues` cannot model a generated spacing scale~~ — closed by asking a different question

Tailwind v4 declares one `--spacing: 0.25rem` and generates utilities as
`calc(var(--spacing) * 4)`, so there is no `--space-4` for the reverse index to
match. Measured on a correct v4 page: 63 false `fuera de la escala` findings, four
per `p-*` element. The auditor **suppressed the whole space group** on such a page
and said why through the `unavailable` channel — honest about what it could not
enumerate, and blind to a `p-[13px]` on the same page.

**The premise was the problem, not the threshold.** "Does this px appear in a map
of the page's token values" cannot be answered on a generated scale; "did the
winning declaration for this edge name a token" can, and it is the question
`typography.ts` had been asking all along. `declarationsFor` now answers it for
both auditors, and `offScaleValues` reports an edge only where the winning
declaration named nothing. `calc(var(--spacing) * 4)` names `--spacing`, so there
is nothing to report; `p-[13px]` compiles to a literal `padding: 13px` and names
nothing, so it is caught.

Measured in Chromium on a real `tailwindcss@4.3.3` build, layout findings: **1 → 5**
— the suppression note gone, the whole generated scale silent on its merits, and
four new findings, all four the arbitrary `p-[13px]` this could not see before. A
true positive **gained**, not a count reduced.

`spaceBase`, `generatesScale` and `MULTIPLIED_TOKEN` are gone with it, and so is
the note. The richer alternative recorded here before — treating an integer or
half-step multiple of the base as on-scale — stays rejected, and now for a second
reason: it answers a question that no longer needs asking. The measurement that
rejected it is worth keeping for its shape: v4's half-steps collapse "multiple of
the base" to roughly "any even px", and every fractional edge a browser produces
on its own — a `21.44px` `<h1>` margin — would fail it.

### ~~What the suppression cost on Bootstrap~~ — closed by the same change

About seventy `--bs-*` tokens reach space-group properties on Bootstrap 5.3.3, so
suppression correctly did not fire and the page reported **nine** off-scale
findings, all false. Both causes are now closed, and neither needed the fix this
file predicted:

- ~~`offScaleValues` cannot see through `calc(var(--x) * -1)` (three of the
  nine).~~ **Fixed** earlier, by asking the index about the edge's magnitude.
- ~~`byName` holds one value per token name, so a token redefined in a narrower
  scope loses the other value; six `.btn` 6px paddings are flagged because the
  value they match was overwritten.~~ **Closed without touching `byName`.**
  `.btn` writes `padding: var(--bs-btn-padding-y) var(--bs-btn-padding-x)`, and the
  declaration names its tokens whatever the flat index later did to their values.
  This file used to say "fix `byName` and Bootstrap goes quiet on its own"; what
  actually silenced it was never asking `byName` in the first place.

Measured on a real Bootstrap 5.3.3 page, layout findings **8 → 0**: the six `.btn`
paddings and two `margin-left/right: 70px` findings on `.container`, whose `auto`
margins the engine resolves against the viewport. Nothing else on that page
changed.

An `auto` declaration is now skipped by name: the number it computes to is the
layout's, not a decision. The same applies to the `inherit` family.

### What asking the declaration does not cover

Residuals, each seen on a real page while measuring the two fixes above:

- ~~**A keyword declaration whose computed value nobody chose.**~~ **Closed** in the
  same pass: an `auto` or `inherit` declaration is skipped by name.
- ~~**A `font:` shorthand carrying a `var()` is invisible to `via`.**~~ **Closed**,
  in the honest direction rather than the convenient one. The shorthand's value is
  now read by name — Chromium answers `getPropertyValue('font')` while answering
  `""` for `font-size` — and a shorthand carrying several components declares its
  properties *without* attributing a token to any of them, because
  `font: var(--text-lg)/1.2 serif` says nothing about which of the three the token
  was spent on. What remains is that `!important` on such a shorthand is not seen
  when ranking (`getPropertyPriority` answers for the longhand, which is empty),
  so a `padding: … !important` shorthand can lose a rank it should win.
- **A token the page never referenced can still answer any question.** Bootstrap's
  `h5 { font-size: 1.25rem }` is declared and literal, and the only token holding
  1.25rem is `--bs-navbar-brand-font-size`, so the finding names it. The value is
  genuinely hardcoded; the token named is nonsense. This is the unused-token
  fallback in `tokenFor`, already recorded under Tests and tooling, seen here for
  the first time on a real stylesheet.
- **A two-component axis shorthand is left unattributed.** `padding-inline: 12px
  16px` sets the left edge from one of the two and which one depends on the writing
  direction, so both edges read as declared through nothing and are measured
  against the scale. The four-side shorthands *are* attributed per component, which
  is what keeps `margin: 0 auto` quiet and `padding: 13px 22px` reported.
- **The cascade resolver lives in `measure/typography.ts`.** It is no longer only
  about typography — the layout tool calls it — and it sits there because
  `specificityOf` and `beats` do. A `measure/cascade.ts` holding the four of them
  plus `readStyleRules` is the tidy-up; it was not done in the same pass as the
  behaviour change, on purpose.

### `byName` stays a flat map: resolving it per element was measured and rejected

`byName` holds one value per custom-property name for the whole document, so a
token redefined in a narrower scope loses its other value.
`getComputedStyle(el).getPropertyValue(name)` would let the browser resolve scope,
`calc()` and `em` — the three things a flat map cannot — and this was the code
review's other deep recommendation. **Implemented against the real pages and
rejected on the numbers.** Anyone reopening it should start here.

The reverse index is what the auditors read, and `getComputedStyle` answers only
the forward question, so scope-correct answers mean resolving *every* declared
token name on every element before the reverse lookup can be made. That cost
turned out not to be the objection: measured in Chromium on Bootstrap 5.3.3,
resolving all 446 names on one element takes **0.1 ms**, against **5.1 ms** for the
stylesheet walk that builds the flat index today. The prediction that this would
give back the hover gain was wrong.

What rejects it is that it changes no answer anywhere it is not wrong. Findings
before → after, typography / off-scale:

| page | tokens | flat | resolved per element |
|---|---:|---|---|
| ordinary rem page | 12 | 3 / 4 | 3 / 4 |
| Tailwind v4 | 21 | 1 / 4 | 1 / 4 |
| playground | 8 | 1 / 1 | 1 / 1 |
| 6 000 rules | 4 | 1 / 8 | 1 / 8 |
| Bootstrap 5.3.3 | 446 | 3 / 0 | **0 / 4** |

Every page that declares its tokens on `:root` — which is every page here but one,
and the whole of the Tailwind ecosystem — is bit-for-bit identical. On the one page
with component-scoped tokens it is worse in both directions: it drops three
typography findings and adds four off-scale findings on Bootstrap's own reboot
(`p { margin-bottom: 1rem }` and the heading margins), which were silent only
because 16px coincided with a token scoped to a component the element is not in.

Underneath that is a question of meaning, which is the part worth keeping. The
recommendation this index powers is "18px is hardcoded and `--text-lg` already
covers it" — a claim about the *design system having a name for this value*, not
about a custom property being visible at this node. Per-element resolution answers
the second question, and on a component-scoped system it answers "no token" for
tokens the author could perfectly well reach for.

Two things would change the verdict, and neither exists on the pages measured: a
page that declares its tokens in `em`, which `toPx` deliberately refuses and only
an element can resolve, or one where a literal an author wrote coincides with a
scoped token's value. The `.btn` paddings this was going to fix are already fixed —
by asking what the declaration named, one section up.

### A gradient or an image behind the text means no contrast reading at all

`sampleColor` answers a reading with `contrast: null` and a reason whenever the
climb meets a `background-image` it cannot sample, rather than falling back to the
white a browser paints under an unstyled document. That fallback was reporting
white text on a gradient hero as `#ffffff sobre #ffffff (1:1)`, badged critical —
a failure that exists nowhere on the page.

The cost is real and accepted: a page whose `<body>` carries any background image
loses the reading for every element with a transparent background, because the
image genuinely does decide what is behind the text and nothing here can say what.
Sampling the composited pixel would answer it properly, which means either
`captureElement`'s extension channel or a canvas rasterisation of a gradient's own
stops — a subproject, not a threshold.

`parseCssColor` reads `oklch()`, `oklab()`, `lch()`, `lab()`, `color(srgb …)` and
`color(srgb-linear …)`. Everything else `color()` can name — `display-p3` most
plausibly — needs a matrix per space and answers null instead, which now costs a
missing number rather than a wrong one.

### `nearMissAlignments` compares only a container's first 32 children

The comparison is O(n²) and was unbounded: a 500-row table is 124,750 `relate`
calls in one synchronous scan. The layout tool says so through the same
`unavailable` channel it uses for a generated spacing scale, naming how many
containers were truncated. What it cannot do is sample: a misalignment that only
appears at row 400 is invisible. Nothing measured suggests that shape exists in
hand-authored markup, and a generated list repeats one bug rather than hiding it
past the cap.

### ~~`offScaleValues` still counts user-agent defaults as authored~~ — fixed

`MIN_EDGE = 4` removed the 1–2px input padding, but user-agent values above the
floor stayed — the `16px` paragraph margin, a `21.44px` heading margin, `40px` list
padding, the `6px` Chrome puts on a `<button>`. This item used to say the real fix
was "distinguishing what the author wrote from what the browser supplied, which is
separate work", and used to predict that whoever did it would close eleven of the
playground's seventeen layout findings at once.

**It was the same problem as the inherited `font-size`, not a second one**, and both
are now fixed in one place: `measure/declarations.ts` answers whether a declaration
in the page's own stylesheets sets a property *on this element*, and neither auditor
says anything about a value where the answer is no. A value that arrived by
inheritance and one the browser supplied are the same absence — there is no
declaration on the element for an agent to edit, so a finding there is true and
useless.

Measured in Chromium, layout findings before → after: playground **17 → 6** (the
predicted eleven, exactly — the `21.44px` heading margins, four `16px` paragraph
margins, the `40px` list padding, the two `6px` button paddings), an ordinary rem
page 12 → 6, a 6 000-rule page 11 → 9. Typography findings on the same pages 2 → 2,
13 → 4, 43 → 1. Every departure was an inherited or user-agent value; the
hand-written `.card-title { font-size: 14px }`, the declared `padding: 22px` and the
one `<p>` on the 6 000-rule page that really does declare `font-size: 16px` all
still report. The injected controls — `padding: 13px`, a hand-written
`font-size: 14px`, a 3px misalignment — still fire on every page.

The cost is one `element.matches` pass per rendered element in the layout tool,
where there used to be none: the rules are filtered once per scan to those that set
an edge at all, and the scan went 17 ms → 70 ms on the 6 000-rule page. A typography
reading pays nothing, because the answer is collected during the cascade walk it
already makes.

### CSS nesting is invisible to `via` resolution

`measure/style-rules.ts` descends grouping rules, but a `CSSStyleRule` that
carries nested rules is not descended, so a value written inside a nested block
resolves `via` to null and gets reported as hardcoded — the same false-positive
class the `@layer` fix closed.

Verified in Chromium: a nested selector serialises as `& .title` and
`matches()` returns false against it, so this is not a one-line change. The
walker's own doc comment now names this gap instead of claiming it descends
anything with `cssRules`.

**This is the highest-value item on the list, and it earned that late.**
`@tailwindcss/typography` emits nested CSS, so the `:where()` cascade inversion
fixed in this branch could only be *demonstrated* on a hand-flattened copy of
the plugin's output — on the real nested version, the walker never sees the rule
at all. Every cascade fix is therefore inert on that plugin until nesting is
descended, and the same will be true of any modern framework that ships nested
CSS. What looks like a resolved false positive is resolved only on flattened
input.

### Smaller gaps in the cascade simulation

- `beats()` has no `@layer` awareness, so a later layer does not win as it
  should.
- `@import`ed sheets are invisible to the walker.
- `@scope` and `@starting-style` are descended and can yield a wrong `via`.
  Safe direction, near-zero prevalence today.
- `specificityOf` remains a declared approximation. It now scores a selector
  list per selector rather than summing across it, and scores `:where()` at zero
  and `:is()`/`:not()`/`:has()` at their most specific argument — both were real
  cascade inversions, on framework preflight and on `@tailwindcss/typography`.
  An escaped identifier used to be on this list and was the worst item on it: a
  `\:` inside one class counted as an extra pseudo-class, so `.md\:text-sm`
  scored 200 against a spec-correct 100 and `.lg\:hover\:text-xl` 300 — every
  Tailwind variant and arbitrary-value utility over-scored, which is the whole
  vocabulary of the target ecosystem. `columnsOf` is now one left-to-right pass
  rather than a regex per column, which fixed that and the double-counted
  attribute value together, and made the class column's floor at zero
  unnecessary. What is left is genuine approximation: `:nth-child(2 of .a)`, and a
  `]` or a `,` inside a quoted attribute value.

Note that minification hides the preflight case: lightningcss splits the
selector list into separate rules, so the defect appears on an unminified dev
server — which is where this tool runs.

---

## The bridge and the agent channel

### The daemon has no authentication

It is bound to loopback and CORS reflects only loopback origins, state-changing
routes refuse `cross-site` requests via `Sec-Fetch-Site`, and a caller may now
claim and settle only for its own origin.

**The sentence that used to stand here said the remaining gaps were
"denial-of-service rather than disclosure", and it was false.** `GET
/requests?origin=X` compared `X` to nothing and `PUT /results` took no origin at
all, so any other loopback page — Storybook, a docs server, another project's
Vite — could claim the request an agent queued for `:5173` and settle it with an
invented measurement, and the agent would go and edit the `file:line` in it. That
is disclosure and forgery. It is fixed, and the correction is recorded rather than
quietly overwritten: this file is read for reassurance, and false reassurance is
the one thing it must never give.

What remains:

- A browser that sends no `Sec-Fetch-Site` at all — before Safari 16.4 or
  Firefox 90 — reopens the simple-`<img>` path. The code's comment justifies the
  absent header as "a client that is not a browser", which is optimistic rather
  than wrong. Now that the origin comparison exists, such a browser also gets a
  free pass on it, which is the same assumption doing more work.
- ~~A page on `localhost` at **any port** sends `same-site` with no `Origin` for a
  bare `<img>`, so anything the developer's own dev server renders can still
  consume a pending request.~~ **Closed.** Every `fetch` carries an `Origin`, so a
  `same-site` request without one is a subresource and fails the comparison rather
  than skipping it. The trust boundary argument was right about who is behind that
  request and wrong about there being nothing to compare.
- An `/etc/hosts` alias on a publicly registrable TLD — `myapp.dev`,
  `app.example.com` pointed at `127.0.0.1` — is denied, and the npm path does not
  work on one. An `Origin` cannot separate it from the real site of that name and
  there is nothing else here to ask, so this is a limitation rather than a bug. The
  reserved TLDs people actually use for this (`.test`, `.local`, `.internal`) and
  `*.localhost` are allowed.

`http://foo.localhost` used to be listed here as "not a hole" because it failed the
loopback origin test. **It now passes it, deliberately.** Chrome still reports it as
cross-site against `localhost`, which is what the `Sec-Fetch-Site` exception
already covers; `.localhost` is reserved by RFC 6761 and resolvers map it to
loopback, so a page served from one came from this machine.

### Targeting one document out of an origin: what it does not cover

`run_audit`, `inspect_element` and `measure_gap` take an optional `url` and the
daemon filters at claim time. Three things it deliberately does not do:

- Matching is on origin and path, ignoring query and fragment. Two tabs differing
  only by query string are one document to this filter. Requiring them to match
  would mean an agent naming a route it read in the source could never reach the tab
  the user has open, which is the more common case by a wide margin.
- `list_findings` is keyed by origin, so auditing a second route on one origin
  replaces the first route's cached findings. The answer names the page it holds, so
  this is visible rather than silent, but it is still one slot per origin.
- A backgrounded tab does not poll at all (`document.visibilityState`), so
  targeting a document whose tab is not in the foreground reports that nobody
  answered. Correct — nothing is looking at that page — but the message says to open
  a page that is already open.

### Queue residuals

- ~~Evicting a request that a browser has already claimed is not distinguished
  from evicting an unclaimed one.~~ **Half closed.** Eviction now takes the oldest
  *unanswered* entry: a `settled` one is an answer the browser already produced and
  an `await` is about to collect, and discarding it made that caller wait out its
  whole timeout to be told nobody answered work that had in fact been done.
  `claimed`-but-unsettled is still not distinguished from untouched, which is the
  weaker half of the original item — a claimed request is work in progress, not an
  answer in hand.
- `params` on an incoming `POST /requests` are still not validated against the
  tool's schema. What is validated is the layer above: `inspect_element` and
  `measure_gap` now check the `selector` and `to` their own schemas declare, so a
  malformed tool call fails immediately with the real reason instead of burning the
  15 s budget and being misread as "no tab open". A request posted straight over
  HTTP still gets none of that.
- Awaiting the same request id twice is not defined.
- Settling a request after its timeout returns 404, which reads as an error
  rather than as "too late".

### Other

- ~~The extension relay trusts `payload.origin` from the page.~~ **Fixed.** The
  service worker takes the origin from `sender` — the browser's own account of the
  frame the message came from, which page script cannot reach — and stamps it over
  `payload.origin` on the claim and on the result. A relay that cannot tell who is
  asking refuses rather than falling back to that claim; the page then reaches
  loopback directly, where the browser stamps a real `Origin` for it.
- The health backoff can now pause **ack** polling for up to about 30 s, not
  only request polling. New behaviour, worth watching before it is called
  correct.
- ~~`manifest.json` matches `*.localhost` while the origin regex denies it. The
  extension always fetches from its service worker, so nothing depends on the
  difference today.~~ **The claim was only true of the extension path**, which is
  the half that does not need the regex; the npm path on `http://app.localhost:3000`
  was refused outright. The regex now allows it, and the mismatch has flipped
  direction: the origin regex allows `127.0.0.2`, the private IPv4 ranges and
  `.test`/`.local`/`.internal`, and `manifest.json` matches none of them. So on
  those addresses the npm path works and the extension injects no content script at
  all. Widening the manifest costs a fresh host-permission grant from every existing
  user, which is why it was not done in the same pass.
- A correlation id now rides on every bridge request, announced as a version on the
  marker attribute (`data-local-toolbar-bridge="2"`) so an older relay and an older
  page bundle each keep working against a newer counterpart. The residual is that
  against an older half there is still no correlation, which is the behaviour that
  half always had.

---

## The overlay

### A typography reading costs O(rules) per element

`readTypography` ranks every declaration of every property against the element it
is reading, so one reading walks the page's whole cascade. Measured in Chromium:
**61 ms per reading on a 6 000-rule page**, against 0.35 ms on the playground's
ten rules — and the panel's other two instruments together are under a
millisecond, so this is the whole cost.

It only became visible when the inspect panel started following the hover: a
burst of forty hover changes cost 2 774 ms. `INSPECT_SETTLE_MS` bounds it by
reading once the pointer stops (the same burst now costs 3 ms), which is a
schedule, not a fix — a single reading still costs 61 ms on that page, and any
future caller that reads many elements pays it per element.

Caching the two whole-document walks (`readTokens` and `readStyleRules`) behind a
`MutationObserver` was tried and measured: 69 ms → 61 ms. It does not pay, and it
buys a copy of the page's CSS that a runtime `insertRule` invalidates
unobserved. The remaining 61 ms is `varReferences` calling `element.matches()`
once per rule; making *that* cheap — indexing rules by selector, or asking the
cascade a different question — is the real item, and it is not a threshold change.

### ~~A guide with nothing along it copies nothing, silently~~ — fixed

`copyGuide` returned `'manual'` for an empty report and `buildGuideReport`
discarded the outcome, so "Copiar la guía" on a guide no element aligns with did
nothing at all: no clipboard write, no toast. Found in the browser at x=400 on
the playground, where the proximity test correctly reports zero (span containment
used to report 43). `CopyOutcome` now separates `empty` from `manual` — "there was
nothing to copy" is a different thing to say than "the clipboard refused it" — and
one `announceCopy` says which, so no action can announce a success it did not get.
The decision the item was waiting on went the way it guessed: a toast saying the
guide is alone, not a report nobody asked for.

---

## Tests and tooling

- `toRect` is duplicated **four** times across the codebase, not two.
- `MAX_OFFSET` is one of four tolerance constants that are not linked to each
  other; a change to one silently disagrees with the rest.
- The ruler tick test is the weakest on the branch: it passes without
  intermediate ticks. It should pin what it claims to pin.
- The `ruler` icon is shared by three palette commands.
- `byValue.size` now holds up to two entries per token, since values are indexed
  both as authored and as computed px. Nothing reads it as a token count today;
  nothing should start.
- A shorthand that spans properties (`font`, `inset`, `inset-block`,
  `inset-inline`) records no usage at all, which is deliberate: recording the
  shorthand's own name silenced a correct lookup, and folding `font` into a group
  would reopen the `font-size`/`line-height` confusion. The residual is that a
  token used *only* inside such a shorthand falls back to the unused-token
  policy and is therefore unconstrained — it can be offered as the answer to a
  `padding` question.
- The extension has been exercised in the Chromium that `agent-browser` drives,
  **not in Arc**, where it is actually loaded. Arc runs without a remote
  debugging port and enabling one means quitting the user's browser, so this gap
  is deliberate rather than an oversight. The auditors and the npm-path
  transport are covered; the service-worker path in Arc specifically is not.

---

## A note on method

Three defects on this branch survived a full review because a fixture was
convenient rather than representative: a token removed from a fixture to dodge a
collision, and a playground that declares every token in `px` while the target
ecosystem declares them in `rem`. Each cost a round to find.

Two habits caught them and are worth keeping. **Measure both directions** — the
suite proved the auditors fire long before anything asked whether they stay
quiet, and the question that finally asked produced four false-positive bugs.
And **prove a silence is discrimination**: inject a known defect and confirm the
auditor still fires on exactly that edge. A zero that cannot be made non-zero is
indistinguishable from a dead auditor, and one falling count on this branch
turned out to be a broken property gate rather than progress.
