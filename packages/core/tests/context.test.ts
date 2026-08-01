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

	it('ignores a library source and uses the nearest app frame instead', async () => {
		// Regression test from running against a real styled-components app.
		// styled-components builds the host element on the caller's behalf, so
		// getSource reports a location inside its own bundle — accurate and
		// useless, since that file cannot be edited.
		const resolver = createContextResolver(
			deps({
				getSource: async () => ({
					fileName: 'http://localhost:5199/node_modules/.vite/deps/styled-components.js',
					lineNumber: 1273,
					columnNumber: 180,
				}),
				getOwnerStack: async () => [
					{ functionName: 'Profile', fileName: 'src/components/Profile.tsx', lineNumber: 24 },
				],
			}),
		);
		const result = await resolver.resolve(element());
		expect(result?.source?.fileName).toBe('src/components/Profile.tsx');
		expect(result?.source?.lineNumber).toBe(24);
		expect(result?.degraded).toBe(false);
	});

	it('degrades when neither the source nor any frame is app code', async () => {
		const resolver = createContextResolver(
			deps({
				getSource: async () => ({ fileName: 'node_modules/.vite/deps/x.js', lineNumber: 1 }),
				getOwnerStack: async () => [
					{ functionName: 'Lib', fileName: 'node_modules/lib/index.js', lineNumber: 2 },
				],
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

describe('resolveContext', () => {
	it('resolves every element in a batch, superseding none', async () => {
		// Regression, found running the accessibility audit against the playground:
		// three findings went in and one came out with a source. The hover resolver
		// shares a generation counter across calls, so in a batch each resolution
		// cancels the previous one and only the last survives. Batch resolution
		// must not carry that policy.
		const { resolveContext } = await import('../src/engine/context.js');
		const sources = ['a.tsx', 'b.tsx', 'c.tsx'];
		let call = 0;
		const batchDeps = deps({
			getSource: async () => {
				const fileName = sources[call++] as string;
				// Stagger completion so an earlier call lands after a later one.
				await new Promise((resolve) => setTimeout(resolve, (3 - call) * 5));
				return { fileName, lineNumber: 1 };
			},
		});

		const resolved = await Promise.all(
			sources.map(() => resolveContext(element('img'), batchDeps)),
		);

		expect(resolved.map((context) => context.source?.fileName).sort()).toEqual([
			'a.tsx',
			'b.tsx',
			'c.tsx',
		]);
		expect(resolved.every((context) => context.degraded === false)).toBe(true);
	});
});
