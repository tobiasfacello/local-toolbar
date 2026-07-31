import { describe, expect, it } from 'vitest';
import { isUsefulComponentName } from '../src/engine/names.js';

describe('isUsefulComponentName', () => {
	it('accepts ordinary component names', () => {
		for (const name of ['LoginForm', 'ListItem', 'App', 'Panel']) {
			expect(isUsefulComponentName(name), name).toBe(true);
		}
	});

	it('rejects host elements written in lowercase', () => {
		for (const name of ['div', 'span', 'form']) {
			expect(isUsefulComponentName(name), name).toBe(false);
		}
	});

	it('rejects React internals that add no navigational value', () => {
		for (const name of [
			'Fragment',
			'Suspense',
			'StrictMode',
			'Provider',
			'Consumer',
			'ForwardRef',
			'Memo',
			'Anonymous',
			'Unknown',
		]) {
			expect(isUsefulComponentName(name), name).toBe(false);
		}
	});

	it('rejects decorated internals such as ForwardRef(Foo)', () => {
		expect(isUsefulComponentName('ForwardRef(Button)')).toBe(false);
		expect(isUsefulComponentName('Memo(List)')).toBe(false);
	});

	it('rejects empty, single-character and nullish names', () => {
		for (const name of ['', 'X', null, undefined]) {
			expect(isUsefulComponentName(name)).toBe(false);
		}
	});
});
