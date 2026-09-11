import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('bippy', () => ({
	getFiberFromHostInstance: () => null,
	getDisplayName: () => null,
	isCompositeFiber: () => false,
	isInstrumentationActive: () => true,
	safelyInstallRDTHook: vi.fn(),
}));

vi.mock('bippy/source', () => ({
	getSource: async () => null,
	getOwnerStack: async () => [],
}));

/**
 * Every test in this file exercises the one a11y failure mode that matters
 * here: axe never loaded. That must not also take layout and typography
 * down with them, since neither depends on it.
 */
vi.mock('../src/diagnostics/axe-loader.js', () => ({
	loadAxe: () => Promise.reject(new Error('axe unavailable in test')),
}));

const { mountOverlay } = await import('../src/bootstrap.js');

const disposers: Array<() => void> = [];
const mount = () => {
	const dispose = mountOverlay();
	disposers.push(dispose);
	return dispose;
};

const press = (key: string, modifiers: Partial<KeyboardEventInit> = {}) =>
	document.dispatchEvent(new KeyboardEvent('keydown', { key, ...modifiers }));

/** Lets the audit's chain of awaits (start → resolveFindings) settle. */
const flush = async (): Promise<void> => {
	for (let step = 0; step < 5; step += 1) {
		await new Promise((resolve) => setTimeout(resolve, 0));
	}
};

/**
 * The closed shadow root the overlay normally attaches hides the palette
 * from a test. Opened the same way `bootstrap.test.ts` does it, scoped so it
 * only affects tests that opt in.
 */
const openShadow = (): void => {
	const attach = Element.prototype.attachShadow;
	vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (
		this: Element,
		init: ShadowRootInit,
	) {
		return attach.call(this, { ...init, mode: 'open' });
	});
};

const shadowOf = (): ShadowRoot => {
	const host = document.querySelector('[data-local-toolbar]') as HTMLElement;
	return host.shadowRoot as ShadowRoot;
};

/**
 * Toggles the palette with `?`, open or closed.
 *
 * Opening focuses the search box, and nothing blurs it again on close — so a
 * second toggle in the same test would find `shadow.activeElement` still the
 * search input, read that as "the caret is in a field" via `typing()`, and
 * swallow this very `?` before the palette handler ever saw it. Blurring
 * first is what makes the palette toggle reliably more than once per test.
 */
const togglePalette = (): void => {
	(shadowOf().activeElement as HTMLElement | null)?.blur();
	press('?');
};

const rowByTitle = (title: string): HTMLElement | undefined =>
	Array.from(shadowOf().querySelectorAll<HTMLElement>('.lt-palette-row')).find(
		(candidate) => candidate.querySelector('.lt-palette-title')?.textContent === title,
	);

/** Opens the palette and clicks the row whose title matches exactly. */
const runCommand = (title: string): void => {
	togglePalette();
	rowByTitle(title)?.click();
};

const badgeFor = (title: string): string | null => {
	togglePalette();
	const badge = rowByTitle(title)?.querySelector('.lt-pill-badge')?.textContent ?? null;
	togglePalette(); // close it again, so the next open starts from a clean, blurred slate
	return badge;
};

/** jsdom computes no layout, so the rect an audit needs is stubbed directly. */
const stubRect = (
	element: HTMLElement,
	box: { left: number; top: number; width: number; height: number },
): void => {
	element.getBoundingClientRect = () =>
		({
			left: box.left,
			top: box.top,
			width: box.width,
			height: box.height,
			right: box.left + box.width,
			bottom: box.top + box.height,
			x: box.left,
			y: box.top,
		}) as DOMRect;
};

/**
 * Content that gives layout and typography something to find, independent of
 * whatever axe is doing: two siblings whose padding is off the page's own
 * scale, and a font-size written by hand that duplicates a declared token.
 */
const seedFindableContent = (): void => {
	const style = document.createElement('style');
	style.textContent = ':root { --space-3: 24px; --text-lg: 18px; }';
	document.head.append(style);

	const container = document.createElement('div');
	for (const left of [0, 200]) {
		const thumb = document.createElement('div');
		thumb.className = 'thumb';
		thumb.style.paddingTop = '22px';
		stubRect(thumb, { left, top: 0, width: 50, height: 20 });
		container.append(thumb);
	}
	document.body.append(container);

	const paragraph = document.createElement('p');
	paragraph.style.fontSize = '18px';
	paragraph.textContent = 'Hardcodeado';
	// Rendered on purpose: the typography auditor no longer measures an element
	// that is not laid out, which in jsdom is every element that has not said so.
	stubRect(paragraph, { left: 0, top: 40, width: 200, height: 20 });
	document.body.append(paragraph);
};

beforeEach(() => {
	localStorage.clear();
	sessionStorage.clear();
	document.head.replaceChildren();
	document.body.replaceChildren();
});

afterEach(() => {
	while (disposers.length > 0) disposers.pop()?.();
	document.body.innerHTML = '';
	document.head.replaceChildren();
	localStorage.clear();
	sessionStorage.clear();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

/** The findings panel, distinguished from the Open Graph sheet — both use `.lt-sheet`. */
const findingsSheet = (): HTMLElement | undefined =>
	Array.from(shadowOf().querySelectorAll<HTMLElement>('.lt-sheet')).find(
		(sheet) => sheet.querySelector('.lt-sheet-title')?.textContent === 'Hallazgos',
	);

const tabButton = (label: string): HTMLElement | undefined =>
	Array.from(findingsSheet()?.querySelectorAll<HTMLElement>('button') ?? []).find((button) =>
		button.textContent?.startsWith(label),
	);

describe('running the audit when axe is unavailable', () => {
	it('still merges layout and typography findings, and lets them be copied', async () => {
		openShadow();
		seedFindableContent();
		mount();

		runCommand('Audit');
		await flush();

		// jsdom has no Clipboard API of its own; stubbed the same way copy.test.ts
		// stubs it for the action this command calls under the hood.
		const writeText = vi.fn().mockResolvedValue(undefined);
		vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
		runCommand('Copiar los hallazgos');
		await flush();

		// A change to the implementation that put layout/typography's `.start()`
		// back behind a11y's early return would leave findingCount at 0, the row
		// disabled, and this call never made — the same failure the badge and
		// console assertions below would also catch, from a different angle.
		expect(writeText).toHaveBeenCalledTimes(1);
		const copied = writeText.mock.calls[0][0];
		expect(copied).toContain('fuera de la escala');
		expect(copied).toContain('debería ser var(--text-lg)');
	});

	it('reflects every audited kind in the badge and the completion message, not just a11y', async () => {
		openShadow();
		seedFindableContent();
		mount();
		const info = vi.spyOn(console, 'info').mockImplementation(() => {});

		runCommand('Audit');
		await flush();

		// 2 off-scale padding findings (layout) + 1 hardcoded-token finding
		// (typography) + 0 from a11y, which never ran.
		expect(badgeFor('Audit')).toBe('3');

		const summary = info.mock.calls
			.map((call) => String(call[0]))
			.find((message) => message.startsWith('[local-toolbar] audit:'));
		expect(summary).toBe('[local-toolbar] audit: 3 issues — press ⌘⇧C to copy them with their source locations');
	});
});

describe('running the audit twice', () => {
	it('drops the findings the second run no longer reports', async () => {
		// An agent audits, fixes some of what it found, and audits again. Vite's HMR
		// patches the module without a full reload, so the store survives — and
		// `merge` unions by id and never removes, so the fixed findings came back
		// under a description promising the most recent run, each still carrying a
		// `file:line` resolved against an element that is no longer in the document.
		openShadow();
		seedFindableContent();
		mount();

		runCommand('Audit');
		await flush();
		expect(findingsSheet()?.querySelectorAll('.lt-issue')).toHaveLength(3);

		// The fix: the paragraph now reaches its size through the token, and one of
		// the two thumbnails is on the scale.
		const paragraph = document.querySelector('p') as HTMLElement;
		paragraph.style.fontSize = 'var(--text-lg)';
		(document.querySelectorAll('.thumb')[1] as HTMLElement).style.paddingTop = '24px';

		runCommand('Audit');
		await flush();

		expect(findingsSheet()?.querySelectorAll('.lt-issue')).toHaveLength(1);
	});

	it('clears the list when the second run finds nothing at all', async () => {
		// `merge` bails on an empty batch, so a page whose every finding was fixed
		// kept reporting all of them — the worst version of the same defect, since
		// there is then nothing on the page for any of them to be about.
		openShadow();
		seedFindableContent();
		mount();

		runCommand('Audit');
		await flush();
		expect(findingsSheet()?.querySelectorAll('.lt-issue')).toHaveLength(3);

		// The seeded content only — `document.body.replaceChildren()` would take the
		// overlay host with it.
		for (const thumb of document.querySelectorAll('.thumb')) thumb.remove();
		document.querySelector('p')?.remove();

		runCommand('Audit');
		await flush();

		expect(findingsSheet()?.querySelectorAll('.lt-issue') ?? []).toHaveLength(0);
	});
});

describe('seeing the audit findings, not just the badge', () => {
	it('opens a panel with the findings once the audit finishes', async () => {
		openShadow();
		seedFindableContent();
		mount();

		runCommand('Audit');
		await flush();

		const sheet = findingsSheet();
		expect(sheet?.hidden).toBe(false);
		// 2 layout findings + 1 typography finding — a11y never ran (see the mock
		// at the top of this file) but that must not hide the other two.
		expect(sheet?.querySelectorAll('.lt-issue')).toHaveLength(3);
	});

	it('tells a person accessibility never ran, instead of just showing no findings', async () => {
		openShadow();
		seedFindableContent();
		mount();

		runCommand('Audit');
		await flush();

		// The exact gap a reviewer flagged: `markUnavailable` used to have no
		// consumer, so an empty accessibility tab was indistinguishable from a
		// clean one.
		expect(findingsSheet()?.textContent).toContain('axe unavailable in test');
	});

	it('scopes the list to one tool at a time, and back to every audited kind', async () => {
		openShadow();
		seedFindableContent();
		mount();

		runCommand('Audit');
		await flush();

		tabButton('Layout')?.click();
		expect(findingsSheet()?.querySelectorAll('.lt-issue')).toHaveLength(2);

		tabButton('Tipografía')?.click();
		expect(findingsSheet()?.querySelectorAll('.lt-issue')).toHaveLength(1);

		tabButton('Todos')?.click();
		expect(findingsSheet()?.querySelectorAll('.lt-issue')).toHaveLength(3);
	});

	it('highlights a finding on the page when its row is clicked', async () => {
		openShadow();
		seedFindableContent();
		mount();

		runCommand('Audit');
		await flush();

		const label = shadowOf().querySelector<HTMLElement>('.lt-label');
		expect(label?.hidden).toBe(true);

		findingsSheet()?.querySelector<HTMLElement>('.lt-issue')?.click();

		expect(label?.hidden).toBe(false);
	});

	it('re-opens on the "every kind" tab on a fresh run, even after Open Graph left its own kind active', async () => {
		openShadow();
		seedFindableContent();
		mount();

		runCommand('Open Graph');
		await flush();

		runCommand('Audit');
		await flush();

		// A stale `activeKind` left as `'open-graph'` would show none of the
		// three audited kinds and leave every tab looking unselected.
		expect(findingsSheet()?.querySelectorAll('.lt-issue')).toHaveLength(3);
	});
});
