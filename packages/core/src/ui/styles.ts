/**
 * Kept as a TS string rather than a `.css?raw` import so the package works
 * unbuilt, straight from source, in both Vite and vitest without a loader.
 */
export const overlayCss = `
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
`;
