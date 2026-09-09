import { describe, expect, it, vi } from 'vitest';
import { mapInFlight, resolveFindings } from '../src/diagnostics/resolve.js';
import type { Finding } from '../src/diagnostics/types.js';

const finding = (id: string, element: Element | null = document.createElement('img')): Finding => ({
	id,
	kind: 'a11y',
	title: id,
	detail: '',
	element,
	preview: '<img>',
	context: null,
	severity: 'critical',
	magnitude: null,
	data: null,
});

describe('resolveFindings', () => {
	it('resolves every finding that has an element', async () => {
		const resolved: string[] = [];
		await resolveFindings(
			[finding('a'), finding('b')],
			async () => ({ preview: 'x' }) as never,
			(id) => resolved.push(id),
		);
		expect(resolved.sort()).toEqual(['a', 'b']);
	});

	it('never runs more than six at a time', async () => {
		// Source map symbolication is network-bound and browsers cap concurrent
		// connections per host at about six. Copying fifty findings must not open
		// fifty requests the browser would only queue anyway.
		let inFlight = 0;
		let peak = 0;
		const resolveOne = async () => {
			inFlight += 1;
			peak = Math.max(peak, inFlight);
			await new Promise((resolve) => setTimeout(resolve, 1));
			inFlight -= 1;
			return { preview: 'x' } as never;
		};

		await resolveFindings(
			Array.from({ length: 30 }, (_, index) => finding(`id-${index}`)),
			resolveOne,
			() => {},
		);

		expect(peak).toBeLessThanOrEqual(6);
	});

	it('skips findings whose element is gone', async () => {
		const resolveOne = vi.fn(async () => ({ preview: 'x' }) as never);
		await resolveFindings([finding('gone', null)], resolveOne, () => {});
		expect(resolveOne).not.toHaveBeenCalled();
	});

	it('skips findings that already have a context', async () => {
		const resolveOne = vi.fn(async () => ({ preview: 'x' }) as never);
		const done = { ...finding('done'), context: { preview: 'y' } as never };
		await resolveFindings([done], resolveOne, () => {});
		expect(resolveOne).not.toHaveBeenCalled();
	});

	it('keeps going when one resolution throws', async () => {
		// One bad finding must not abandon the other forty-nine.
		const resolved: Array<[string, unknown]> = [];
		let call = 0;
		await resolveFindings(
			[finding('bad'), finding('good')],
			async () => {
				if (call++ === 0) throw new Error('symbolication failed');
				return { preview: 'x' } as never;
			},
			(id, context) => resolved.push([id, context]),
		);

		expect(resolved).toHaveLength(2);
		expect(resolved.some(([, context]) => context === null)).toBe(true);
	});

	it('does nothing when there is nothing to resolve', async () => {
		const resolveOne = vi.fn();
		await expect(
			resolveFindings([], resolveOne as never, () => {}),
		).resolves.toBeUndefined();
		expect(resolveOne).not.toHaveBeenCalled();
	});
});

describe('mapInFlight', () => {
	it('holds the same six-at-a-time cap for any caller, not only findings', async () => {
		// The guide report used a bare `Promise.all`, so a guide with thirty
		// elements along it opened thirty source-map lookups at once — against the
		// six concurrent connections a browser actually grants, which is the cap
		// this pool exists to hold. Extracted rather than copied so there is one
		// answer to that, not two.
		let inFlight = 0;
		let peak = 0;

		await mapInFlight(Array.from({ length: 30 }, (_, index) => index), async () => {
			inFlight += 1;
			peak = Math.max(peak, inFlight);
			await new Promise((resolve) => setTimeout(resolve, 1));
			inFlight -= 1;
		});

		expect(peak).toBeLessThanOrEqual(6);
	});

	it('answers in input order, whatever order the tasks finish in', async () => {
		// The guide report pairs each answer with a rect by index, so a pool that
		// returned completion order would attach the wrong offset to the wrong
		// element — a wrong file:line, which is the one error this tool must not make.
		const results = await mapInFlight([30, 20, 10], async (delay) => {
			await new Promise((resolve) => setTimeout(resolve, delay));
			return delay;
		});

		expect(results).toEqual([30, 20, 10]);
	});

	it('does nothing, and starts no worker, for an empty list', async () => {
		const task = vi.fn();
		await expect(mapInFlight([], task as never)).resolves.toEqual([]);
		expect(task).not.toHaveBeenCalled();
	});
});
