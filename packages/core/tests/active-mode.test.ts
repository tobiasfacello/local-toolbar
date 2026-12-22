import { describe, expect, it } from 'vitest';
import {
	activeMode,
	MODE_ICON,
	MODE_LABEL,
	type ModeSnapshot,
} from '../src/ui/active-mode.js';

const IDLE: ModeSnapshot = {
	commentMode: 'off',
	tweaking: false,
	panel: 'none',
	frozen: false,
	selectionCount: 0,
	inspectorActive: false,
};

describe('activeMode', () => {
	it('is idle when nothing is on', () => {
		expect(activeMode(IDLE)).toBe('idle');
	});

	it('reports each mode on its own', () => {
		expect(activeMode({ ...IDLE, commentMode: 'pointing' })).toBe('commenting');
		expect(activeMode({ ...IDLE, inspectorActive: true, frozen: true })).toBe('freeze');
		expect(activeMode({ ...IDLE, inspectorActive: true, selectionCount: 2 })).toBe('selecting');
		expect(activeMode({ ...IDLE, inspectorActive: true })).toBe('inspecting');
		expect(activeMode({ ...IDLE, panel: 'open-graph' })).toBe('open-graph');
	});

	it('treats every comment mode past off as commenting', () => {
		for (const mode of ['pointing', 'composing', 'thread', 'confirming'] as const) {
			expect(activeMode({ ...IDLE, commentMode: mode })).toBe('commenting');
		}
	});

	it('tells the style controls apart from a plain comment', () => {
		expect(activeMode({ ...IDLE, commentMode: 'composing', tweaking: true })).toBe('tweaking');
	});

	it('prefers the most invasive mode when several are on', () => {
		// The button offers a way out of whatever is interfering most with the
		// page, so the order is by how much each one takes over.
		const everything: ModeSnapshot = {
			commentMode: 'pointing',
			tweaking: false,
			panel: 'open-graph',
			frozen: true,
			selectionCount: 3,
			inspectorActive: true,
		};
		expect(activeMode(everything)).toBe('commenting');
		expect(activeMode({ ...everything, commentMode: 'off' })).toBe('freeze');
		expect(activeMode({ ...everything, commentMode: 'off', frozen: false })).toBe('selecting');
		expect(
			activeMode({ ...everything, commentMode: 'off', frozen: false, selectionCount: 0 }),
		).toBe('inspecting');
	});
});

describe('the presentation tables', () => {
	it('covers every mode, so the button can never render blank', () => {
		const modes = [
			'commenting',
			'tweaking',
			'freeze',
			'selecting',
			'inspecting',
			'open-graph',
			'idle',
		] as const;
		for (const mode of modes) {
			expect(MODE_ICON[mode]).toBeTruthy();
			expect(MODE_LABEL[mode]).toBeTruthy();
		}
	});

	it('labels idle as the action it performs, not the state it is in', () => {
		// Idle is the only mode where clicking turns something on rather than off.
		expect(MODE_LABEL.idle).toBe('Comentar');
	});
});
