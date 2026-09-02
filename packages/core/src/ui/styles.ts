/**
 * Kept as a TS string rather than a `.css?raw` import so the package works
 * unbuilt, straight from source, in both Vite and vitest without a loader.
 */
export const overlayCss = `
/*
 * The UA rule behind the \`hidden\` attribute is \`[hidden] { display: none }\`,
 * which any author rule setting \`display\` outranks. Several elements here are
 * \`display: flex\` or \`display: block\`, so without this they stay visible when
 * hidden — the edit controls and the screenshot slot both did.
 */
[hidden] {
  display: none !important;
}

/*
 * ⌘. hides the chrome without disabling anything — the "get this out of my
 * screenshot" key. The toast is the deliberate exception: it is what tells you
 * the toolbar is still there and how to bring it back.
 */
:host([data-lt-hidden]) > *:not(.lt-toast) {
  display: none !important;
}

.lt-canvas {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 2147483645;
}

.lt-label,
.lt-toolbar {
  position: fixed;
  top: 0;
  left: 0;
  z-index: 2147483647;
  display: flex;
  gap: var(--lt-space-8);
  align-items: center;
  padding: var(--lt-space-4) var(--lt-space-8);
  border-radius: var(--lt-radius-sm);
  background: var(--lt-overlay-solid);
  color: var(--lt-text);
  font-family: var(--lt-font-mono);
  font-size: var(--lt-font-size-label);
  line-height: var(--lt-line-height-label);
  white-space: nowrap;
  pointer-events: none;
}

.lt-label[hidden],
.lt-toolbar[hidden] {
  display: none;
}

.lt-toolbar {
  top: auto;
  bottom: var(--lt-space-16);
  left: 50%;
  transform: translateX(-50%);
  pointer-events: auto;
}

.lt-label-name {
  color: var(--lt-selection);
}

.lt-label-source {
  color: var(--lt-primary);
}

.lt-label-source[data-state="pending"] {
  opacity: 0.6;
}

.lt-label-source[data-state="degraded"] {
  color: var(--lt-secondary);
  font-style: italic;
}

.lt-toolbar-action {
  padding: var(--lt-space-2) var(--lt-space-8);
  border: 1px solid var(--lt-glass-border-start);
  border-radius: var(--lt-radius-sm);
  background: var(--lt-glass-bg);
  color: inherit;
  font: inherit;
  cursor: pointer;
  transition: background var(--lt-duration-fast) var(--lt-ease-smooth-out);
}

.lt-toolbar-action:hover {
  background: var(--lt-neutral05);
}

/* ---------------------------------------------------------------- comments */

.lt-pins {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 2147483646;
}

.lt-pin {
  position: absolute;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  margin: -12px 0 0 -12px;
  border: 1px solid var(--lt-halo-dark);
  border-radius: var(--lt-radius-circle);
  background: var(--lt-selection);
  color: var(--lt-halo-dark);
  font-family: var(--lt-font-mono);
  font-size: var(--lt-font-size-caption);
  line-height: 1;
  cursor: pointer;
  pointer-events: auto;
  /* The pin sits on a page whose colours we do not know, so it carries both
     halos: whichever one contrasts wins, the same trick the highlight uses. */
  box-shadow: 0 0 0 1px var(--lt-halo-light), 0 2px 8px rgb(0 0 0 / 40%);
  transition: transform var(--lt-duration-fast) var(--lt-ease-smooth-out);
}

.lt-pin:hover {
  transform: scale(1.15);
}

/* An orphan has lost its element and is drawn at its last known position.
   Hollow rather than hidden: the request is still real, only its anchor is not. */
.lt-pin[data-orphan="true"] {
  background: var(--lt-overlay-solid);
  color: var(--lt-selection);
  border-style: dashed;
  border-color: var(--lt-selection);
}

.lt-panel {
  position: fixed;
  top: 0;
  left: 0;
  z-index: 2147483647;
  display: flex;
  flex-direction: column;
  gap: var(--lt-space-8);
  width: 300px;
  padding: var(--lt-space-12);
  border: 1px solid var(--lt-glass-border-start);
  border-radius: var(--lt-radius-md);
  background: var(--lt-overlay-solid);
  color: var(--lt-text);
  font-family: var(--lt-font-mono);
  font-size: var(--lt-font-size-body-sm);
  line-height: var(--lt-line-height-body-sm);
  box-shadow: 0 8px 32px rgb(0 0 0 / 45%);
  pointer-events: auto;
}

.lt-panel[hidden] {
  display: none;
}

.lt-panel-where {
  color: var(--lt-selection);
  font-size: var(--lt-font-size-caption);
  line-height: var(--lt-line-height-caption);
  overflow-wrap: anywhere;
}

.lt-panel-where[data-state="degraded"] {
  color: var(--lt-secondary);
  font-style: italic;
}

.lt-input {
  min-height: 64px;
  padding: var(--lt-space-8);
  border: 1px solid var(--lt-glass-border-start);
  border-radius: var(--lt-radius-sm);
  background: var(--lt-glass-bg);
  color: inherit;
  font: inherit;
  resize: vertical;
}

.lt-input::placeholder {
  color: var(--lt-secondary);
}

.lt-input:focus-visible {
  outline: 2px solid var(--lt-selection);
  outline-offset: -1px;
}

.lt-row {
  display: flex;
  gap: var(--lt-space-8);
  align-items: center;
  justify-content: space-between;
}

.lt-actions {
  display: flex;
  gap: var(--lt-space-4);
  align-items: center;
}

.lt-icon-button {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--lt-radius-sm);
  background: none;
  color: var(--lt-primary);
  cursor: pointer;
  transition: background var(--lt-duration-fast) var(--lt-ease-smooth-out);
}

.lt-icon-button:hover {
  background: var(--lt-neutral05);
  color: var(--lt-text);
}

.lt-icon-button:focus-visible {
  outline: 2px solid var(--lt-selection);
}

.lt-icon-button svg {
  width: 14px;
  height: 14px;
}

.lt-button {
  padding: var(--lt-space-4) var(--lt-space-12);
  border: 1px solid var(--lt-glass-border-start);
  border-radius: var(--lt-radius-sm);
  background: var(--lt-glass-bg);
  color: inherit;
  font: inherit;
  cursor: pointer;
  transition: background var(--lt-duration-fast) var(--lt-ease-smooth-out);
}

.lt-button:hover {
  background: var(--lt-neutral05);
}

.lt-button[data-variant="primary"] {
  border-color: var(--lt-selection);
  background: var(--lt-selection);
  color: var(--lt-halo-dark);
}

.lt-button[data-variant="danger"] {
  border-color: #e5484d;
  background: #e5484d;
  color: #fff;
}

.lt-button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.lt-body {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.lt-shot {
  display: block;
  width: 100%;
  border: 1px solid var(--lt-glass-border-start);
  border-radius: var(--lt-radius-sm);
}

.lt-shots {
  display: flex;
  flex-direction: column;
  gap: var(--lt-space-6);
}

.lt-shots[hidden] {
  display: none;
}

.lt-shots-strip:empty {
  display: none;
}

.lt-shots-strip {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: var(--lt-space-6);
}

.lt-shot-item {
  position: relative;
  aspect-ratio: 1;
  overflow: hidden;
  border: 1px solid var(--lt-glass-border-start);
  border-radius: var(--lt-radius-sm);
  background: var(--lt-glass-bg);
}

.lt-shot-thumb {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.lt-shot-remove {
  position: absolute;
  top: var(--lt-space-2);
  right: var(--lt-space-2);
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: var(--lt-radius-circle);
  background: var(--lt-overlay-solid);
  color: var(--lt-text);
  cursor: pointer;
  opacity: 0;
  transition: opacity var(--lt-duration-fast) var(--lt-ease-smooth-out);
}

/* Revealed on hover, but never hidden from the keyboard. */
.lt-shot-item:hover .lt-shot-remove,
.lt-shot-remove:focus-visible {
  opacity: 1;
}

.lt-shot-remove svg {
  width: 12px;
  height: 12px;
}

.lt-attach-error {
  margin: 0;
  color: #ff6369;
  font-size: var(--lt-font-size-caption);
  line-height: var(--lt-line-height-caption);
}

/*
 * The drop surface, drawn only while a file is actually over the panel.
 * A pseudo-element rather than a node: it must never take the pointer, or the
 * drop would land on it instead of on the panel listening for it.
 */
.lt-panel[data-dropping="true"]::after {
  content: "Soltá la imagen acá";
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  border: 1px dashed var(--lt-selection);
  border-radius: inherit;
  background: var(--lt-overlay-solid);
  color: var(--lt-selection);
  font-size: var(--lt-font-size-caption);
  line-height: var(--lt-line-height-caption);
  pointer-events: none;
}

.lt-menu {
  position: absolute;
  right: var(--lt-space-8);
  top: var(--lt-space-32);
  display: flex;
  flex-direction: column;
  min-width: 140px;
  padding: var(--lt-space-4);
  border: 1px solid var(--lt-glass-border-start);
  border-radius: var(--lt-radius-sm);
  background: var(--lt-overlay-solid);
  box-shadow: 0 8px 24px rgb(0 0 0 / 45%);
}

.lt-menu[hidden] {
  display: none;
}

.lt-menu-item {
  display: flex;
  gap: var(--lt-space-8);
  align-items: center;
  padding: var(--lt-space-6) var(--lt-space-8);
  border: 0;
  border-radius: var(--lt-radius-sm);
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.lt-menu-item:hover {
  background: var(--lt-neutral05);
}

.lt-menu-item[data-variant="danger"] {
  color: #ff6369;
}

.lt-menu-item svg {
  width: 14px;
  height: 14px;
  flex: none;
}

.lt-scrim {
  position: fixed;
  inset: 0;
  z-index: 2147483647;
  display: grid;
  place-items: center;
  background: rgb(0 0 0 / 55%);
  pointer-events: auto;
}

.lt-scrim[hidden] {
  display: none;
}

.lt-modal {
  width: 340px;
  padding: var(--lt-space-20);
  border: 1px solid var(--lt-glass-border-start);
  border-radius: var(--lt-radius-md);
  background: var(--lt-overlay-solid);
  color: var(--lt-text);
  font-family: var(--lt-font-mono);
  text-align: center;
}

.lt-modal-title {
  margin: 0 0 var(--lt-space-4);
  font-size: var(--lt-font-size-body-sm);
  line-height: var(--lt-line-height-body-sm);
}

.lt-modal-note {
  margin: 0 0 var(--lt-space-20);
  color: var(--lt-secondary);
  font-size: var(--lt-font-size-label);
  line-height: var(--lt-line-height-label);
}

.lt-modal-actions {
  display: flex;
  gap: var(--lt-space-8);
  justify-content: center;
}

/* ------------------------------------------------------------------ sheets */

.lt-sheet {
  position: fixed;
  top: 50%;
  left: 50%;
  z-index: 2147483647;
  display: flex;
  flex-direction: column;
  gap: var(--lt-space-16);
  width: min(560px, calc(100vw - var(--lt-space-32)));
  max-height: min(70vh, 640px);
  padding: var(--lt-space-20);
  /*
   * Same treatment as the palette's list, and for the same reason: the native
   * scrollbar cuts the panel open and shows the page behind it, and reaching
   * the end of a sheet must not start scrolling the host's page underneath.
   */
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--lt-glass-border-start) transparent;
  transform: translate(-50%, -50%);
  border: 1px solid var(--lt-glass-border-start);
  border-radius: var(--lt-radius-lg);
  background: var(--lt-overlay-solid);
  color: var(--lt-text);
  font-family: var(--lt-font-mono);
  font-size: var(--lt-font-size-body-sm);
  line-height: var(--lt-line-height-body-sm);
  box-shadow: 0 16px 48px rgb(0 0 0 / 55%);
  pointer-events: auto;
}

.lt-sheet-head {
  display: flex;
  gap: var(--lt-space-8);
  align-items: center;
  justify-content: space-between;
}

.lt-sheet-title {
  margin: 0;
  color: var(--lt-selection);
  font-size: var(--lt-font-size-body-sm);
  line-height: var(--lt-line-height-body-sm);
}

.lt-keys {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: var(--lt-space-6) var(--lt-space-16);
  margin: 0;
  align-items: baseline;
}

.lt-keys dt {
  color: var(--lt-selection);
  white-space: nowrap;
}

.lt-keys dd {
  margin: 0;
  color: var(--lt-primary);
}

/* --------------------------------------------------------------- og card */

.lt-og {
  display: flex;
  flex-direction: column;
  gap: var(--lt-space-12);
}

/*
 * 1.91:1 is the ratio Facebook, X and LinkedIn all crop to. Enforcing it here
 * is the point of the preview: an image that looks right in the repo can lose
 * its subject once every consumer crops it the same way.
 */
.lt-og-image {
  display: block;
  width: 100%;
  /* Capped so the issues below stay on screen. The preview is context; the
     list is the reason the panel exists. */
  max-height: 180px;
  aspect-ratio: 1.91 / 1;
  object-fit: cover;
  border: 1px solid var(--lt-glass-border-start);
  border-radius: var(--lt-radius-sm);
  background: var(--lt-neutral05);
}

.lt-og-empty {
  display: grid;
  place-items: center;
  width: 100%;
  /* Capped so the issues below stay on screen. The preview is context; the
     list is the reason the panel exists. */
  max-height: 180px;
  aspect-ratio: 1.91 / 1;
  border: 1px dashed var(--lt-secondary);
  border-radius: var(--lt-radius-sm);
  color: var(--lt-secondary);
  text-align: center;
}

.lt-og-host {
  color: var(--lt-secondary);
  font-size: var(--lt-font-size-caption);
  line-height: var(--lt-line-height-caption);
  text-transform: uppercase;
}

.lt-og-title {
  margin: 0;
  font-size: var(--lt-font-size-body-sm);
  line-height: var(--lt-line-height-body-sm);
}

.lt-og-description {
  margin: 0;
  color: var(--lt-primary);
  font-size: var(--lt-font-size-label);
  line-height: var(--lt-line-height-label);
}

.lt-issues {
  display: flex;
  flex-direction: column;
  gap: var(--lt-space-8);
  margin: 0;
  padding: 0;
  list-style: none;
}

.lt-issue {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: var(--lt-space-8);
  align-items: baseline;
}

/*
 * Only the findings panel's rows carry \`role="button"\` — the Open Graph
 * sheet's own \`lt-issue\` rows have nothing to click through to, so they stay
 * plain list items rather than gaining an affordance they cannot act on.
 */
.lt-issue[role="button"] {
  padding: var(--lt-space-4);
  margin: calc(var(--lt-space-4) * -1);
  border-radius: var(--lt-radius-sm);
  cursor: pointer;
  transition: background var(--lt-duration-fast) var(--lt-ease-smooth-out);
}

.lt-issue[role="button"]:hover,
.lt-issue[role="button"]:focus-visible {
  background: var(--lt-neutral05);
}

.lt-issue[role="button"]:focus-visible {
  outline: 2px solid var(--lt-selection);
  outline-offset: -1px;
}

.lt-badge {
  padding: var(--lt-space-2) var(--lt-space-6);
  border-radius: var(--lt-radius-sm);
  background: var(--lt-neutral15);
  color: var(--lt-text);
  font-size: var(--lt-font-size-caption);
  line-height: var(--lt-line-height-caption);
  text-transform: uppercase;
}

.lt-badge[data-severity="critical"],
.lt-badge[data-severity="serious"] {
  background: #e5484d;
  color: #fff;
}

.lt-issue-detail {
  color: var(--lt-secondary);
  font-size: var(--lt-font-size-label);
  line-height: var(--lt-line-height-label);
}

.lt-note {
  margin: 0;
  color: var(--lt-secondary);
  font-size: var(--lt-font-size-label);
  line-height: var(--lt-line-height-label);
}

/* -------------------------------------------------------------- inspect */

.lt-inspect-group {
  display: flex;
  flex-direction: column;
  gap: var(--lt-space-8);
}

.lt-inspect-heading {
  margin: 0;
  color: var(--lt-secondary);
  font-size: var(--lt-font-size-caption);
  line-height: var(--lt-line-height-caption);
  text-transform: uppercase;
}

.lt-inspect-size {
  margin: 0;
  color: var(--lt-selection);
  font-size: var(--lt-font-size-body-sm);
  line-height: var(--lt-line-height-body-sm);
}

.lt-inspect-sample {
  margin: 0;
  color: var(--lt-secondary);
  font-size: var(--lt-font-size-label);
  line-height: var(--lt-line-height-label);
  overflow-wrap: anywhere;
}

.lt-inspect-rows {
  display: flex;
  flex-direction: column;
  gap: var(--lt-space-6);
}

.lt-inspect-row {
  display: flex;
  align-items: baseline;
  gap: var(--lt-space-8);
}

.lt-inspect-label {
  flex: 0 0 96px;
  color: var(--lt-secondary);
}

.lt-inspect-value {
  flex: 1;
  color: var(--lt-text);
  overflow-wrap: anywhere;
}

.lt-inspect-token {
  flex: 0 0 auto;
  color: var(--lt-selection);
  font-size: var(--lt-font-size-caption);
}

/*
 * The one row this panel exists for: a value hardcoded even though a token
 * already holds it. A \`via\` token above reads as confirmation and stays
 * quiet; this is the opposite — the token exists and the CSS ignored it —
 * so it gets the same red the audits use for a real problem, not a footnote.
 */
.lt-inspect-token[data-state="unused"] {
  padding: var(--lt-space-2) var(--lt-space-6);
  border-radius: var(--lt-radius-sm);
  background: #e5484d;
  color: #fff;
  font-weight: 600;
}

.lt-inspect-swatch {
  display: inline-block;
  width: 12px;
  height: 12px;
  border: 1px solid var(--lt-glass-border-start);
  border-radius: var(--lt-radius-sm);
}

/* ------------------------------------------------------------- disabled */

.lt-toast {
  position: fixed;
  bottom: var(--lt-space-16);
  left: 50%;
  z-index: 2147483647;
  padding: var(--lt-space-8) var(--lt-space-16);
  transform: translateX(-50%);
  border: 1px solid var(--lt-glass-border-start);
  border-radius: var(--lt-radius-pill);
  background: var(--lt-overlay-solid);
  color: var(--lt-text);
  font-family: var(--lt-font-mono);
  font-size: var(--lt-font-size-label);
  line-height: var(--lt-line-height-label);
  box-shadow: 0 8px 24px rgb(0 0 0 / 45%);
  pointer-events: none;
}

/*
 * The pill is the only thing on screen when nothing is happening, which is the
 * whole point: without it, a working toolbar and a dead one look identical.
 */
.lt-pill {
  position: fixed;
  z-index: 2147483646;
  display: flex;
  flex-direction: column;
  gap: var(--lt-space-2);
  padding: var(--lt-space-4);
  border: 1px solid var(--lt-glass-border-start);
  border-radius: var(--lt-radius-pill);
  background: var(--lt-overlay-solid);
  box-shadow: 0 8px 24px rgb(0 0 0 / 45%);
  pointer-events: auto;
  touch-action: none;
  transition:
    inset var(--lt-duration-base) var(--lt-ease-smooth-out),
    opacity var(--lt-duration-fast) var(--lt-ease-smooth-out);
}

.lt-pill[data-dragging] {
  transition: none;
  cursor: grabbing;
  opacity: 0.85;
}

/* Eight anchors. \`inset\` on all four keeps every case in one declaration. */
.lt-pill[data-anchor="top-left"]     { inset: var(--lt-space-16) auto auto var(--lt-space-16); }
.lt-pill[data-anchor="top"]          { inset: var(--lt-space-16) auto auto 50%; transform: translateX(-50%); }
.lt-pill[data-anchor="top-right"]    { inset: var(--lt-space-16) var(--lt-space-16) auto auto; }
.lt-pill[data-anchor="right"]        { inset: 50% var(--lt-space-16) auto auto; transform: translateY(-50%); }
.lt-pill[data-anchor="bottom-right"] { inset: auto var(--lt-space-16) var(--lt-space-16) auto; }
.lt-pill[data-anchor="bottom"]       { inset: auto auto var(--lt-space-16) 50%; transform: translateX(-50%); }
.lt-pill[data-anchor="bottom-left"]  { inset: auto auto var(--lt-space-16) var(--lt-space-16); }
.lt-pill[data-anchor="left"]         { inset: 50% auto auto var(--lt-space-16); transform: translateY(-50%); }

.lt-pill-button {
  position: relative;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: var(--lt-radius-circle);
  background: transparent;
  color: var(--lt-primary);
  cursor: pointer;
  transition:
    background var(--lt-duration-fast) var(--lt-ease-smooth-out),
    color var(--lt-duration-fast) var(--lt-ease-smooth-out);
}

.lt-pill-button:hover {
  background: var(--lt-neutral05);
  color: var(--lt-text);
}

.lt-pill-button:focus-visible {
  outline: 2px solid var(--lt-selection);
  outline-offset: 2px;
}

.lt-pill-button svg {
  width: 16px;
  height: 16px;
}

/*
 * Active state cannot lean on the accent alone. It is a neutral now, a step
 * away from the resting colour, so the filled ground is what carries it.
 */
.lt-pill[data-mode]:not([data-mode="idle"]) .lt-pill-primary {
  background: var(--lt-selection);
  color: var(--lt-halo-dark);
}

.lt-pill-badge {
  position: absolute;
  top: -2px;
  right: -2px;
  min-width: 14px;
  height: 14px;
  padding: 0 3px;
  border-radius: var(--lt-radius-pill);
  background: var(--lt-selection);
  color: var(--lt-halo-dark);
  font-family: var(--lt-font-mono);
  font-size: 9px;
  line-height: 14px;
  text-align: center;
}

/*
 * The bottom edge already holds the multi-selection bar and the toast, both
 * centred. Only the \`bottom\` anchor collides; the bottom corners do not.
 */
:host([data-lt-pill-bottom]) {
  --lt-pill-clearance: 56px;
}

.lt-toolbar,
.lt-toast {
  bottom: calc(var(--lt-space-16) + var(--lt-pill-clearance, 0px));
}

.lt-palette {
  position: fixed;
  top: 12vh;
  left: 50%;
  z-index: 2147483647;
  display: flex;
  flex-direction: column;
  width: min(560px, calc(100vw - var(--lt-space-32)));
  transform: translateX(-50%);
  border: 1px solid var(--lt-glass-border-start);
  border-radius: var(--lt-radius-md);
  background: var(--lt-overlay-solid);
  color: var(--lt-text);
  font-family: var(--lt-font-mono);
  box-shadow: 0 24px 64px rgb(0 0 0 / 55%);
  pointer-events: auto;
}

.lt-palette-head {
  display: flex;
  align-items: center;
  gap: var(--lt-space-8);
  padding: var(--lt-space-12);
  border-bottom: 1px solid var(--lt-glass-border-start);
}

.lt-palette-search {
  flex: 1;
  border: 0;
  background: transparent;
  color: var(--lt-text);
  font-family: inherit;
  font-size: var(--lt-font-size-body-sm);
  outline: none;
}

.lt-palette-search::placeholder {
  color: var(--lt-secondary);
}

.lt-palette-quick {
  display: flex;
  gap: var(--lt-space-8);
  padding: var(--lt-space-12);
  border-bottom: 1px solid var(--lt-glass-border-start);
}

.lt-palette-quick-button {
  position: relative;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border: 1px solid var(--lt-glass-border-start);
  border-radius: var(--lt-radius-circle);
  background: var(--lt-glass-bg);
  color: var(--lt-primary);
  cursor: pointer;
}

.lt-palette-quick-button:hover:not(:disabled) {
  background: var(--lt-neutral05);
  color: var(--lt-text);
}

.lt-palette-quick-button:disabled {
  opacity: 0.35;
  cursor: default;
}

.lt-palette-quick-button svg {
  width: 16px;
  height: 16px;
}

/*
 * The reference lets the native scrollbar cut the panel and show the page
 * behind it. Three things fix that: a thin scrollbar in our own colours, a
 * fade instead of a hard edge, and containment so reaching the end does not
 * start scrolling the host page underneath.
 */
.lt-palette-list {
  max-height: min(60vh, 420px);
  padding: var(--lt-space-8) 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--lt-glass-border-start) transparent;
  mask-image: linear-gradient(
    to bottom,
    transparent 0,
    black 12px,
    black calc(100% - 12px),
    transparent 100%
  );
}

.lt-palette-section {
  margin: 0;
  padding: var(--lt-space-8) var(--lt-space-12) var(--lt-space-4);
  color: var(--lt-secondary);
  font-size: var(--lt-font-size-caption);
  font-weight: 400;
  text-transform: uppercase;
}

.lt-palette-row {
  display: flex;
  align-items: center;
  gap: var(--lt-space-8);
  width: 100%;
  padding: var(--lt-space-8) var(--lt-space-12);
  border: 0;
  background: transparent;
  color: var(--lt-text);
  font-family: inherit;
  font-size: var(--lt-font-size-body-sm);
  text-align: left;
  cursor: pointer;
}

.lt-palette-row:hover:not([data-disabled]),
.lt-palette-row[data-active] {
  background: var(--lt-neutral05);
}

.lt-palette-row[data-disabled] {
  color: var(--lt-secondary);
  cursor: default;
}

.lt-palette-icon {
  display: grid;
  place-items: center;
  color: var(--lt-primary);
}

.lt-palette-icon svg {
  width: 16px;
  height: 16px;
}

.lt-palette-title {
  flex: 1;
}

.lt-palette-reason {
  color: var(--lt-secondary);
  font-size: var(--lt-font-size-caption);
}

.lt-palette-key,
.lt-palette-esc {
  padding: var(--lt-space-2) var(--lt-space-6);
  border: 1px solid var(--lt-glass-border-start);
  border-radius: var(--lt-radius-sm);
  color: var(--lt-secondary);
  font-family: var(--lt-font-mono);
  font-size: var(--lt-font-size-caption);
}
`;

/**
 * Applied to the host document, not the shadow root.
 *
 * Comment mode has to change the cursor over the page's own elements, and a
 * rule inside the shadow root cannot reach them. Swapping the cursor is also
 * why this is a stylesheet rather than an element tracking the pointer: a
 * follower would add a repaint on every `pointermove` to a page that is not
 * ours.
 */
export const commentCursorCss = `
[data-local-toolbar-commenting],
[data-local-toolbar-commenting] * {
  cursor: url("data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyOCIgaGVpZ2h0PSIyOCIgdmlld0JveD0iMCAwIDI4IDI4Ij48ZyBmaWx0ZXI9InVybCgjcykiPjxwYXRoIGQ9Ik0zIDMuNWE4LjUgOC41IDAgMCAxIDguNS0uNWg1QTguNSA4LjUgMCAwIDEgMjUgMTEuNXY1YTguNSA4LjUgMCAwIDEtOC41IDguNWgtNWwtNiA0LjV2LTQuNUE4LjUgOC41IDAgMCAxIDMgMTYuNXoiIGZpbGw9IiNjNWM3YmMiIHN0cm9rZT0iIzAwMCIgc3Ryb2tlLXdpZHRoPSIxLjUiLz48L2c+PHBhdGggZD0iTTE0IDkuNXY5TTkuNSAxNGg5IiBzdHJva2U9IiMwMDAiIHN0cm9rZS13aWR0aD0iMi4yIiBzdHJva2UtbGluZWNhcD0icm91bmQiLz48ZGVmcz48ZmlsdGVyIGlkPSJzIj48ZmVEcm9wU2hhZG93IGR4PSIwIiBkeT0iMSIgc3RkRGV2aWF0aW9uPSIxIiBmbG9vZC1vcGFjaXR5PSIuNCIvPjwvZmlsdGVyPjwvZGVmcz48L3N2Zz4=") 4 4, crosshair !important;
}
`;
