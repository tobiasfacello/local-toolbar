import { beforeEach, describe, expect, it } from 'vitest';
import { createTreeCursor } from '../src/engine/tree-cursor.js';

const buildTree = () => {
	const root = document.createElement('main');
	const section = document.createElement('section');
	const link = document.createElement('a');
	section.append(link);
	root.append(section);
	document.body.append(root);
	return { root, section, link };
};

describe('createTreeCursor', () => {
	beforeEach(() => {
		document.body.innerHTML = '';
	});

	it('walks up through ancestors', () => {
		const { root, section, link } = buildTree();
		const cursor = createTreeCursor();
		cursor.enter(link);
		expect(cursor.up()).toBe(section);
		expect(cursor.up()).toBe(root);
	});

	it('walks back down along the path it came from', () => {
		const { link } = buildTree();
		const cursor = createTreeCursor();
		cursor.enter(link);
		cursor.up();
		expect(cursor.down()).toBe(link);
	});

	it('stops at the document root instead of escaping the tree', () => {
		const { link } = buildTree();
		const cursor = createTreeCursor();
		cursor.enter(link);
		for (let step = 0; step < 20; step += 1) cursor.up();
		expect(cursor.up()).toBe(null);
	});

	it('returns null going down from the element it entered at', () => {
		const { link } = buildTree();
		const cursor = createTreeCursor();
		cursor.enter(link);
		expect(cursor.down()).toBe(null);
	});

	it('resets its path when entering a new element', () => {
		const { section, link } = buildTree();
		const cursor = createTreeCursor();
		cursor.enter(link);
		cursor.up();
		cursor.enter(section);
		expect(cursor.down()).toBe(null);
	});
});
