import { describe, expect, it } from 'vitest';
import { createContextResolver, type ResolverDeps } from '../src/engine/context.js';

const deferred = <T>() => {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((r) => {
		resolve = r;
	});
	return { promise, resolve };
};

const element = (tag = 'div') => document.createElement(tag);

const deps = (overrides: Partial<ResolverDeps> = {}): ResolverDeps =>
	({
		fiberForElement: () => ({ tag: 0, key: null, type: { name: 'LoginForm' } }),
		nearestComponentName: () => 'LoginForm',
		listItemKey: () => null,
		getSource: async () => ({
			fileName: 'src/App.tsx',
			lineNumber: 46,
			columnNumber: 19,
		}),
		getOwnerStack: async () => [],
		...overrides,
	}) as unknown as ResolverDeps;

describe('createContextResolver', () => {
	it('resolves preview, component name and source', async () => {
		const resolver = createContextResolver(deps());
		const result = await resolver.resolve(element('a'));
		expect(result?.componentName).toBe('LoginForm');
		expect(result?.source?.lineNumber).toBe(46);
		expect(result?.degraded).toBe(false);
	});

	it('carries the element so a multi-selection can be redrawn on scroll', async () => {
		const node = element('a');
		const resolver = createContextResolver(deps());
		expect((await resolver.resolve(node))?.element).toBe(node);
	});

	it('marks the result degraded when no fiber exists', async () => {
		const resolver = createContextResolver(deps({ fiberForElement: () => null }));
		const result = await resolver.resolve(element());
		expect(result?.degraded).toBe(true);
		expect(result?.source).toBe(null);
		expect(result?.preview).toContain('<div');
	});

	it('marks the result degraded when the source cannot be resolved', async () => {
		const resolver = createContextResolver(deps({ getSource: async () => null }));
		expect((await resolver.resolve(element()))?.degraded).toBe(true);
	});

	it('discards a stale resolution when a newer one started', async () => {
		// The core race: hover moves faster than source-map symbolication. If the
		// first resolution wins after the second started, the label would show a
		// source belonging to an element the user is no longer pointing at.
		const first = deferred<{ fileName: string } | null>();
		const second = deferred<{ fileName: string } | null>();
		const sources = [first.promise, second.promise];
		let call = 0;
		const resolver = createContextResolver(deps({ getSource: () => sources[call++] as never }));

		const firstResult = resolver.resolve(element('a'));
		const secondResult = resolver.resolve(element('button'));

		second.resolve({ fileName: 'second.tsx' });
		first.resolve({ fileName: 'first.tsx' });

		expect(await firstResult).toBe(null);
		expect((await secondResult)?.source?.fileName).toBe('second.tsx');
	});

	it('discards everything in flight after cancel()', async () => {
		const pending = deferred<{ fileName: string } | null>();
		const resolver = createContextResolver(
			deps({ getSource: () => pending.promise as never }),
		);
		const result = resolver.resolve(element());
		resolver.cancel();
		pending.resolve({ fileName: 'late.tsx' });
		expect(await result).toBe(null);
	});

	it('never throws when bippy rejects, degrading instead', async () => {
		const resolver = createContextResolver(
			deps({
				getSource: async () => {
					throw new Error('symbolication failed');
				},
			}),
		);
		expect((await resolver.resolve(element()))?.degraded).toBe(true);
	});

	it('drops stack frames pointing at dependencies or bundler output', async () => {
		const resolver = createContextResolver(
			deps({
				getOwnerStack: async () => [
					{ functionName: 'LoginForm', fileName: 'src/login-form.tsx', lineNumber: 46 },
					{
						functionName: 'Router',
						fileName: 'node_modules/react-router/index.js',
						lineNumber: 1,
					},
					{ functionName: 'Chunk', fileName: '/_next/static/chunks/main-app.js', lineNumber: 1 },
				],
			}),
		);
		const result = await resolver.resolve(element());
		expect(result?.stack.map((frame) => frame.name)).toEqual(['LoginForm']);
	});
});
