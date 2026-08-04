import { createEffect, createSignal, onCleanup, type Accessor } from 'solid-js';
import { guard } from '../guard.js';
import { searchCommands, SECTIONS, type Command } from './commands.js';
import { element } from './dom.js';
import { icon } from './icons.js';

export interface PaletteSource {
	open: Accessor<boolean>;
	commands: Accessor<Command[]>;
	close: () => void;
}

export const createPaletteView = (source: PaletteSource, root: ShadowRoot): void => {
	const [query, setQuery] = createSignal('');
	const [cursor, setCursor] = createSignal(0);

	const palette = element('div', 'lt-palette');
	palette.hidden = true;
	palette.setAttribute('role', 'dialog');
	palette.setAttribute('aria-label', 'Comandos de local-toolbar');

	const head = element('div', 'lt-palette-head');
	const search = element('input', 'lt-palette-search');
	search.type = 'text';
	search.placeholder = '¿Qué necesitás?';
	search.setAttribute('aria-label', 'Buscar un comando');
	// Its own class, not `lt-palette-key`: this is the dialog's close hint, not a
	// command's shortcut. They look alike and share the style rule, but sharing
	// the class would make every "find the shortcut of a row" query pick up the
	// header instead, since the header comes first in document order.
	const escape = element('kbd', 'lt-palette-esc', 'Esc');
	head.append(search, escape);

	const quick = element('div', 'lt-palette-quick');
	const list = element('div', 'lt-palette-list');
	const empty = element('p', 'lt-note', 'Ningún comando coincide.');
	empty.hidden = true;

	palette.append(head, quick, list, empty);
	root.append(palette);

	/** The commands the list is currently showing, in the order it shows them. */
	let visible: Command[] = [];

	const runAt = (index: number): void => {
		const command = visible[index];
		if (!command || !command.enabled()) return;
		// A command's `run` is arbitrary code from the rest of the overlay — the
		// keyboard path has always run behind `guard()`, and a palette row is no
		// less able to throw than a shortcut is.
		guard(command.run)();
		source.close();
	};

	/**
	 * Next runnable row in a direction, wrapping.
	 *
	 * Disabled rows are listed but skipped: they exist so you can see the feature
	 * is there and why it is not available, which is not a reason to make the
	 * keyboard stop on them.
	 */
	const step = (from: number, direction: 1 | -1): number => {
		const total = visible.length;
		if (total === 0) return 0;
		for (let offset = 1; offset <= total; offset += 1) {
			// The double modulo is what makes a negative direction wrap instead of
			// producing a negative index.
			const index = (((from + direction * offset) % total) + total) % total;
			if (visible[index]?.enabled()) return index;
		}
		return from;
	};

	const onSearchKey = (event: KeyboardEvent): void => {
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			setCursor(step(cursor(), 1));
			return;
		}
		if (event.key === 'ArrowUp') {
			event.preventDefault();
			setCursor(step(cursor(), -1));
			return;
		}
		if (event.key === 'Enter') {
			event.preventDefault();
			runAt(cursor());
		}
	};

	const onInput = (): void => {
		setQuery(search.value);
		setCursor(0);
	};

	search.addEventListener('input', onInput);
	search.addEventListener('keydown', onSearchKey);

	// --------------------------------------------------------------- reactive

	createEffect(() => {
		const open = source.open();
		palette.hidden = !open;
		if (!open) return;
		// A stale query would hide most of the catalogue and read as the palette
		// having lost its commands.
		search.value = '';
		setQuery('');
		setCursor(0);
		search.focus();
	});

	createEffect(() => {
		if (!source.open()) return;
		const all = source.commands();
		const found = searchCommands(all, query());

		quick.replaceChildren();
		for (const command of all.filter((entry) => entry.quick)) {
			const button = element('button', 'lt-palette-quick-button');
			button.type = 'button';
			button.innerHTML = icon(command.icon);
			button.setAttribute('aria-label', command.title);
			button.disabled = !command.enabled();
			const count = command.badge?.() ?? null;
			if (count !== null) button.append(element('span', 'lt-pill-badge', String(count)));
			button.addEventListener('click', () => {
				if (!command.enabled()) return;
				guard(command.run)();
				source.close();
			});
			quick.append(button);
		}

		// Filled in render order below, section by section, rather than reused
		// from `found` (ranking order) directly. The two orders disagree whenever
		// a query's best match sits in a later section — a search for "o" ranks
		// Open Graph first, but it still renders under "diagnóstico", after
		// everything in "inspección". Indexing `found` made the cursor land on a
		// row nowhere near the one the eye would call "first": arrowing has to
		// move through rows in the order a person actually sees them, and Enter
		// has to run whichever row that leaves highlighted.
		const rows: Command[] = [];

		list.replaceChildren();
		for (const section of SECTIONS) {
			const inSection = found.filter((entry) => entry.section === section);
			if (inSection.length === 0) continue;
			list.append(element('h3', 'lt-palette-section', section));
			for (const command of inSection) {
				const rowIndex = rows.length;
				rows.push(command);

				const row = element('button', 'lt-palette-row');
				row.type = 'button';
				const enabled = command.enabled();
				if (!enabled) row.setAttribute('data-disabled', '');
				if (rowIndex === cursor()) row.setAttribute('data-active', '');

				const glyph = element('span', 'lt-palette-icon');
				glyph.innerHTML = icon(command.icon);
				const title = element('span', 'lt-palette-title', command.title);
				row.append(glyph, title);

				const count = command.badge?.() ?? null;
				if (count !== null) row.append(element('span', 'lt-pill-badge', String(count)));
				if (!enabled && command.disabledReason) {
					row.append(element('span', 'lt-palette-reason', command.disabledReason));
				}
				if (command.shortcut) {
					row.append(element('kbd', 'lt-palette-key', command.shortcut));
				}

				row.addEventListener('click', () => runAt(rowIndex));
				list.append(row);
			}
		}

		visible = rows;
		empty.hidden = rows.length > 0;
	});

	onCleanup(() => {
		search.removeEventListener('input', onInput);
		search.removeEventListener('keydown', onSearchKey);
		palette.remove();
	});
};
