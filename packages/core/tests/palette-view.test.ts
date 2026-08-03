import { createRoot, createSignal } from 'solid-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Command } from '../src/ui/commands.js';
import { createPaletteView } from '../src/ui/palette-view.js';

const command = (overrides: Partial<Command> = {}): Command => ({
	id: 'inspector',
	title: 'Inspector',
	aliases: [],
	section: 'inspección',
	icon: 'crosshair',
	quick: false,
	enabled: () => true,
	run: vi.fn(),
	...overrides,
});

const mountPalette = (commands: Command[]) => {
	const host = document.createElement('div');
	const shadow = host.attachShadow({ mode: 'open' });
	document.body.append(host);
	const [open, setOpen] = createSignal(true);
	const close = vi.fn();
	let dispose = () => {};
	createRoot((d) => {
		dispose = d;
		createPaletteView(
			{ open, commands: () => commands, close },
			shadow as unknown as ShadowRoot,
		);
	});
	const root = shadow.querySelector('.lt-palette') as HTMLElement;
	const search = shadow.querySelector('.lt-palette-search') as HTMLInputElement;
	const rows = () => Array.from(shadow.querySelectorAll<HTMLElement>('.lt-palette-row'));
	return { shadow, root, search, rows, close, setOpen, dispose };
};

beforeEach(() => {
	document.body.replaceChildren();
});

describe('the palette', () => {
	it('is hidden until it is opened', () => {
		const { root, setOpen } = mountPalette([command()]);
		expect(root.hidden).toBe(false);
		setOpen(false);
		expect(root.hidden).toBe(true);
	});

	it('lists a row per command, grouped by section', () => {
		const { rows, shadow } = mountPalette([
			command({ id: 'a', title: 'Inspector', section: 'inspección' }),
			command({ id: 'b', title: 'Comentar', section: 'colaboración' }),
		]);
		expect(rows()).toHaveLength(2);
		expect(shadow.querySelectorAll('.lt-palette-section')).toHaveLength(2);
	});

	it('does not print a heading for a section with no commands', () => {
		const { shadow } = mountPalette([command({ section: 'inspección' })]);
		expect(shadow.querySelectorAll('.lt-palette-section')).toHaveLength(1);
	});

	it('filters as you type', () => {
		const { search, rows } = mountPalette([
			command({ id: 'a', title: 'Inspector' }),
			command({ id: 'b', title: 'Comentar' }),
		]);
		search.value = 'coment';
		search.dispatchEvent(new Event('input'));
		expect(rows()).toHaveLength(1);
		expect(rows()[0].textContent).toContain('Comentar');
	});

	it('runs a command on click and closes', () => {
		const run = vi.fn();
		const { rows, close } = mountPalette([command({ run })]);
		rows()[0].click();
		expect(run).toHaveBeenCalledTimes(1);
		expect(close).toHaveBeenCalledTimes(1);
	});

	it('shows a disabled command with its reason, and refuses to run it', () => {
		const run = vi.fn();
		const { rows, close } = mountPalette([
			command({ enabled: () => false, disabledReason: 'Necesita el inspector', run }),
		]);
		expect(rows()[0].hasAttribute('data-disabled')).toBe(true);
		expect(rows()[0].textContent).toContain('Necesita el inspector');
		rows()[0].click();
		expect(run).not.toHaveBeenCalled();
		expect(close).not.toHaveBeenCalled();
	});

	it('shows a shortcut when the command has one', () => {
		const { shadow } = mountPalette([command({ shortcut: 'Alt+A' })]);
		expect(shadow.querySelector('.lt-palette-key')?.textContent).toBe('Alt+A');
	});

	it('puts only the quick commands in the top row', () => {
		const { shadow } = mountPalette([
			command({ id: 'a', quick: true }),
			command({ id: 'b', quick: false }),
		]);
		expect(shadow.querySelectorAll('.lt-palette-quick button')).toHaveLength(1);
	});

	it('moves the highlight with the arrow keys and runs it with Enter', () => {
		const first = vi.fn();
		const second = vi.fn();
		const { search, rows } = mountPalette([
			command({ id: 'a', title: 'Inspector', run: first }),
			command({ id: 'b', title: 'Comentar', run: second }),
		]);
		expect(rows()[0].hasAttribute('data-active')).toBe(true);
		search.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
		expect(rows()[1].hasAttribute('data-active')).toBe(true);
		search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
		expect(second).toHaveBeenCalledTimes(1);
		expect(first).not.toHaveBeenCalled();
	});

	it('wraps the highlight rather than stopping at the ends', () => {
		const { search, rows } = mountPalette([
			command({ id: 'a', title: 'Inspector' }),
			command({ id: 'b', title: 'Comentar' }),
		]);
		search.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
		expect(rows()[1].hasAttribute('data-active')).toBe(true);
	});

	it('skips a disabled command when arrowing', () => {
		const { search, rows } = mountPalette([
			command({ id: 'a', title: 'Inspector' }),
			command({ id: 'b', title: 'Comentar', enabled: () => false, disabledReason: 'no' }),
			command({ id: 'c', title: 'Freeze' }),
		]);
		search.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
		expect(rows()[2].hasAttribute('data-active')).toBe(true);
	});

	it('resets the query each time it opens', () => {
		// Reopening with the last search still in the box hides most of the
		// catalogue and reads as the palette having lost its commands.
		const { search, setOpen } = mountPalette([command()]);
		search.value = 'zzz';
		search.dispatchEvent(new Event('input'));
		setOpen(false);
		setOpen(true);
		expect(search.value).toBe('');
	});

	it('removes itself on cleanup', () => {
		const { shadow, dispose } = mountPalette([command()]);
		dispose();
		expect(shadow.querySelector('.lt-palette')).toBe(null);
	});
});
