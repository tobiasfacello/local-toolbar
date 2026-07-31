import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEventFreeze } from '../src/actions/freeze.js';

describe('createEventFreeze', () => {
	beforeEach(() => {
		document.body.innerHTML = '';
	});

	it('stops host listeners from seeing pointer events while engaged', () => {
		const host = document.createElement('button');
		document.body.append(host);
		const onMouseLeave = vi.fn();
		host.addEventListener('mouseleave', onMouseLeave);

		const freeze = createEventFreeze();
		freeze.engage();
		host.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));

		expect(onMouseLeave).not.toHaveBeenCalled();
		freeze.release();
	});

	it('lets events through again after release', () => {
		const host = document.createElement('button');
		document.body.append(host);
		const onMouseLeave = vi.fn();
		host.addEventListener('mouseleave', onMouseLeave);

		const freeze = createEventFreeze();
		freeze.engage();
		freeze.release();
		host.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));

		expect(onMouseLeave).toHaveBeenCalledTimes(1);
	});

	it('reports its state and tolerates repeated calls', () => {
		const freeze = createEventFreeze();
		expect(freeze.isEngaged()).toBe(false);
		freeze.engage();
		freeze.engage();
		expect(freeze.isEngaged()).toBe(true);
		freeze.release();
		freeze.release();
		expect(freeze.isEngaged()).toBe(false);
	});
});
