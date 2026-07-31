import { describe, expect, it, vi } from 'vitest';

// Fibers are built by hand: only the shape the wrapper consumes matters, and a
// real React tree would make these cases impossible to construct in isolation.
vi.mock('bippy', () => ({
	getFiberFromHostInstance: vi.fn(),
	getDisplayName: (type: unknown) => (type as { name?: string })?.name ?? null,
	isCompositeFiber: (fiber: { tag: number }) => fiber.tag === 0 || fiber.tag === 1,
	isInstrumentationActive: () => true,
	safelyInstallRDTHook: vi.fn(),
}));

const { listItemKey, nearestComponentName, ownerChain } = await import(
	'../src/engine/fiber.js'
);

const composite = (name: string, key: string | null = null, owner: unknown = null) => ({
	tag: 0,
	key,
	type: { name },
	_debugOwner: owner,
	return: null,
});

describe('nearestComponentName', () => {
	it('prefers the owner over a children-only wrapper in the render tree', () => {
		// Regression test for a bug caught against a real React tree: given
		// `LoginForm` rendering `<Panel><a/></Panel>`, walking `.return` reports
		// `Panel`, which only renders {children} and holds no editable line. The
		// owner chain correctly reports `LoginForm`, where the <a> is written.
		const loginForm = composite('LoginForm');
		const anchor = {
			tag: 5,
			key: null,
			type: 'a',
			_debugOwner: loginForm,
			return: composite('Panel'),
		};
		expect(nearestComponentName(anchor as never)).toBe('LoginForm');
	});

	it('falls back to the render tree when owner information is absent', () => {
		// Production builds and React <19 without the JSX source transform.
		const fiber = { tag: 5, key: null, type: 'div', return: composite('LoginForm') };
		expect(nearestComponentName(fiber as never)).toBe('LoginForm');
	});

	it('walks past React internals to reach real code', () => {
		const fiber = {
			tag: 5,
			key: null,
			type: 'div',
			return: { ...composite('Memo(Panel)'), return: composite('LoginForm') },
		};
		expect(nearestComponentName(fiber as never)).toBe('LoginForm');
	});

	it('returns null when the chain has nothing useful', () => {
		const fiber = { tag: 5, key: null, type: 'div', return: null };
		expect(nearestComponentName(fiber as never)).toBe(null);
	});
});

describe('listItemKey', () => {
	it('returns the key of the fiber itself', () => {
		expect(listItemKey(composite('ListItem', 'b') as never)).toBe('b');
	});

	it('finds a key one boundary up, where .map() puts it', () => {
		const fiber = { tag: 5, key: null, type: 'li', return: composite('ListItem', 'b') };
		expect(listItemKey(fiber as never)).toBe('b');
	});

	it('returns null when no ancestor within reach is keyed', () => {
		const fiber = { tag: 5, key: null, type: 'div', return: composite('App') };
		expect(listItemKey(fiber as never)).toBe(null);
	});
});

describe('ownerChain', () => {
	it('follows _debugOwner, not the return chain', () => {
		const app = composite('App');
		const form = composite('LoginForm', null, app);
		const chain = ownerChain(form as never);
		expect(chain.map((fiber) => (fiber.type as { name: string }).name)).toEqual([
			'LoginForm',
			'App',
		]);
	});
});
