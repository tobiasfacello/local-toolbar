import { afterEach, describe, expect, it } from 'vitest';
import { previewElement } from '../src/engine/preview.js';
import { createTrial, describeChanges } from '../src/tweak/trial.js';

const mount = (html: string): void => {
	document.body.innerHTML = html;
};
const pick = (selector: string): HTMLElement => document.querySelector<HTMLElement>(selector)!;
const order = (): string => [...pick('ul').children].map((item) => item.id).join('');
const LIST = '<ul>\n<li id="a">A</li>\n<li id="b">B</li>\n<li id="c">C</li>\n</ul>';

afterEach(() => {
	document.body.innerHTML = '';
	document.head.innerHTML = '';
});

describe('styles', () => {
	it('wins over inline styles without touching them', () => {
		mount('<p style="padding-top: 8px">x</p>');
		const p = pick('p');
		const trial = createTrial(p);
		trial.setStyle('padding-top', '16px');
		// jsdom ignores !important against inline styles; a real browser does not.
		expect(document.head.textContent).toMatch(/\{padding-top:16px!important\}/);
		expect(p.getAttribute('style')).toBe('padding-top: 8px');
		expect(trial.changes()).toEqual([{ property: 'padding-top', from: '8px', to: '16px' }]);
	});

	it('leaves what the agent wrote in place when it comes off', () => {
		mount('<p style="padding-top: 8px">x</p>');
		const p = pick('p');
		const trial = createTrial(p);
		trial.setStyle('padding-top', '16px');
		p.style.paddingTop = '16px'; // HMR lands the very value that was tried.
		trial.dispose();
		expect(getComputedStyle(p).paddingTop).toBe('16px');
		expect(document.head.innerHTML).toBe('');
		expect(p.getAttributeNames()).toEqual(['style']);
	});

	it('forgets a change that goes back to where it started', () => {
		mount('<p style="padding-top: 8px">x</p>');
		const trial = createTrial(pick('p'));
		trial.setStyle('padding-top', '16px');
		trial.setStyle('padding-top', '8px');
		expect(trial.changes()).toEqual([]);
		trial.setStyle('padding-top', '16px');
		trial.setStyle('padding-top', null);
		expect(trial.changes()).toEqual([]);
	});

	it('keeps two trials on one element apart', () => {
		mount('<p>x</p>');
		const p = pick('p');
		const first = createTrial(p);
		first.setStyle('padding-top', '4px');
		const second = createTrial(p);
		second.setStyle('margin-top', '6px');
		first.dispose();
		expect(getComputedStyle(p).marginTop).toBe('6px');
	});

	it('never shows its own marker in a preview', () => {
		mount('<p class="x">hola</p>');
		const p = pick('p');
		createTrial(p).setStyle('padding-top', '4px');
		expect(previewElement(p)).toBe('<p class="x">hola</p>');
	});
});

describe('text', () => {
	it('changes the existing node, so React keeps its reference', () => {
		mount('<p>antes</p>');
		const p = pick('p');
		const node = p.firstChild;
		const trial = createTrial(p);
		trial.setText('después');
		expect(p.firstChild).toBe(node);
		expect(trial.changes()).toEqual([{ property: 'text', from: 'antes', to: 'después' }]);
		trial.dispose();
		expect(p.textContent).toBe('antes');
	});

	it('is not offered when the text is not a single run', () => {
		mount('<p>a <b>b</b></p>');
		expect(createTrial(pick('p')).text).toBe(null);
	});

	it('stays out of the way once the host has rewritten it', () => {
		mount('<p>antes</p>');
		const p = pick('p');
		const trial = createTrial(p);
		trial.setText('después');
		(p.firstChild as Text).data = 'después'; // Same value, written by HMR.
		trial.dispose();
		expect(p.textContent).toBe('después');
	});
});

describe('order', () => {
	it('moves among siblings and restores the exact markup', () => {
		mount(LIST);
		const original = pick('ul').innerHTML;
		const trial = createTrial(pick('#c'));
		trial.move(-1);
		trial.move(-1);
		trial.move(-1); // Already first: nothing to do.
		expect(order()).toBe('cab');
		expect(trial.changes()).toEqual([{ property: 'order', from: '3/3', to: '1/3' }]);
		trial.dispose();
		expect(pick('ul').innerHTML).toBe(original);
	});

	it('counts a round trip as no change', () => {
		mount(LIST);
		const original = pick('ul').innerHTML;
		const trial = createTrial(pick('#b'));
		trial.move(1);
		trial.move(-1);
		expect(trial.changes()).toEqual([]);
		expect(pick('ul').innerHTML).toBe(original);
	});

	it('does not undo an order the host has since written', () => {
		mount(LIST);
		const trial = createTrial(pick('#b'));
		trial.move(-1);
		pick('ul').insertBefore(pick('#a'), pick('#c')); // What React does for b, a, c.
		trial.dispose();
		expect(order()).toBe('bac');
	});

	it('reads the source position, not the tried one, for the pin', () => {
		mount(LIST.replace(/ id="\w"/g, ''));
		const last = pick('li:last-child');
		const trial = createTrial(last);
		trial.move(-1);
		expect(trial.before.selector).toContain('li:nth-of-type(3)');
	});
});

it('describes changes as plain comment text', () => {
	expect(
		describeChanges([
			{ property: 'padding-top', from: '8px', to: '16px' },
			{ property: 'text', from: 'a', to: 'b\nc' },
		]).split('\n').slice(1),
	).toEqual(['padding-top: 8px → 16px', 'text: "a" → "b\\nc"']);
});
