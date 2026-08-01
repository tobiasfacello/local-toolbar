import { describe, expect, it } from 'vitest';
import { createCommentSession } from '../src/comments/session.js';

const element = () => document.createElement('div');

describe('comment session', () => {
	it('starts off', () => {
		expect(createCommentSession().mode()).toBe('off');
	});

	it('walks the flow from pointing to a thread', () => {
		const session = createCommentSession();
		session.point();
		expect(session.mode()).toBe('pointing');
		session.compose(element());
		expect(session.mode()).toBe('composing');
		session.openThread('a');
		expect(session.mode()).toBe('thread');
		expect(session.openId()).toBe('a');
	});

	it('escapes a draft back to pointing, not out of the mode', () => {
		// Leaving a run of comments in one pass is the normal case. Dropping out
		// entirely on every cancel would make the mode fight the user.
		const session = createCommentSession();
		session.point();
		session.compose(element());
		session.escape();

		expect(session.mode()).toBe('pointing');
		expect(session.draft()).toBe(null);
	});

	it('escapes a thread back to pointing', () => {
		const session = createCommentSession();
		session.point();
		session.openThread('a');
		session.escape();

		expect(session.mode()).toBe('pointing');
		expect(session.openId()).toBe(null);
	});

	it('escapes the confirmation back to the thread it belongs to', () => {
		// One level at a time: cancelling a delete must not also close the comment
		// the user was reading.
		const session = createCommentSession();
		session.point();
		session.openThread('a');
		session.confirmDelete();
		expect(session.mode()).toBe('confirming');

		session.escape();
		expect(session.mode()).toBe('thread');
		expect(session.openId()).toBe('a');
	});

	it('escapes out of the mode only from pointing', () => {
		const session = createCommentSession();
		session.point();
		session.escape();
		expect(session.mode()).toBe('off');
	});

	it('reports nothing to do when already off', () => {
		const session = createCommentSession();
		expect(session.escape()).toBe(false);
	});

	it('refuses to confirm a delete with no thread open', () => {
		const session = createCommentSession();
		session.point();
		session.confirmDelete();
		expect(session.mode()).toBe('pointing');
	});

	it('drops the edit flag when the thread closes', () => {
		const session = createCommentSession();
		session.point();
		session.openThread('a');
		session.setEditing(true);
		session.escape();
		expect(session.editing()).toBe(false);
	});

	it('captures the pointer for every state except off', () => {
		const session = createCommentSession();
		expect(session.capturing()).toBe(false);
		session.point();
		expect(session.capturing()).toBe(true);
	});

	it('clears the draft when a thread opens over it', () => {
		const session = createCommentSession();
		session.point();
		session.compose(element());
		session.openThread('a');
		expect(session.draft()).toBe(null);
	});
});
