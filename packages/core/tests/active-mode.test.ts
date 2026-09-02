import { describe, expect, it } from 'vitest';
import {
	activeMode,
	MODE_ICON,
	MODE_LABEL,
	type ModeSnapshot,
} from '../src/ui/active-mode.js';

const IDLE: ModeSnapshot = {
	commentMode: 'off',
	panel: 'none',
	frozen: false,
	selectionCount: 0,
	inspectorActive: false,
	measuring: false,
	guiding: false,
};

describe('activeMode', () => {
	it('is idle when nothing is on', () => {
		expect(activeMode(IDLE)).toBe('idle');
	});

	it('reports each mode on its own', () => {
		expect(activeMode({ ...IDLE, commentMode: 'pointing' })).toBe('commenting');
		expect(activeMode({ ...IDLE, inspectorActive: true, frozen: true })).toBe('freeze');
		expect(activeMode({ ...IDLE, inspectorActive: true, guiding: true })).toBe('guiding');
		expect(activeMode({ ...IDLE, inspectorActive: true, selectionCount: 2 })).toBe('selecting');
		expect(activeMode({ ...IDLE, inspectorActive: true, measuring: true })).toBe('measuring');
		expect(activeMode({ ...IDLE, inspectorActive: true })).toBe('inspecting');
		expect(activeMode({ ...IDLE, panel: 'open-graph' })).toBe('open-graph');
	});

	it('reports measuring above inspecting', () => {
		expect(
			activeMode({
				commentMode: 'off',
				panel: 'none',
				frozen: false,
				selectionCount: 0,
				inspectorActive: true,
				measuring: true,
				guiding: false,
			}),
		).toBe('measuring');
	});

	it('reports guiding above a held selection, but under freeze', () => {
		expect(activeMode({ ...IDLE, inspectorActive: true, selectionCount: 3, guiding: true })).toBe(
			'guiding',
		);
		expect(
			activeMode({ ...IDLE, inspectorActive: true, guiding: true, frozen: true }),
		).toBe('freeze');
	});

	it('treats every comment mode past off as commenting', () => {
		for (const mode of ['pointing', 'composing', 'thread', 'confirming'] as const) {
			expect(activeMode({ ...IDLE, commentMode: mode })).toBe('commenting');
		}
	});

	it('prefers the most invasive mode when several are on', () => {
		// The button offers a way out of whatever is interfering most with the
		// page, so the order is by how much each one takes over.
		const everything: ModeSnapshot = {
			commentMode: 'pointing',
			panel: 'open-graph',
			frozen: true,
			selectionCount: 3,
			inspectorActive: true,
			measuring: true,
			guiding: true,
		};
		expect(activeMode(everything)).toBe('commenting');
		expect(activeMode({ ...everything, commentMode: 'off' })).toBe('freeze');
		expect(activeMode({ ...everything, commentMode: 'off', frozen: false })).toBe('guiding');
		expect(
			activeMode({ ...everything, commentMode: 'off', frozen: false, guiding: false }),
		).toBe('selecting');
		// Measuring outranks a plain inspector even with nothing selected — it is
		// the selection count, not measuring, that drops out at this step.
		expect(
			activeMode({
				...everything,
				commentMode: 'off',
				frozen: false,
				guiding: false,
				selectionCount: 0,
			}),
		).toBe('measuring');
		expect(
			activeMode({
				...everything,
				commentMode: 'off',
				frozen: false,
				guiding: false,
				selectionCount: 0,
				measuring: false,
			}),
		).toBe('inspecting');
	});
});

describe('the presentation tables', () => {
	it('covers every mode, so the button can never render blank', () => {
		const modes = [
			'commenting',
			'freeze',
			'guiding',
			'selecting',
			'measuring',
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

	it('gives guiding an icon distinct from the modes it usually runs alongside', () => {
		// Every guiding session runs inside an active inspector, often while
		// measuring or with a selection held — reusing either icon would make
		// the pill's glyph stay the same across the single most common toggle
		// this mode has, with only the (unread-at-a-glance) aria-label differing.
		expect(MODE_ICON.guiding).not.toBe(MODE_ICON.measuring);
		expect(MODE_ICON.guiding).not.toBe(MODE_ICON.selecting);
		expect(MODE_ICON.guiding).not.toBe(MODE_ICON.inspecting);
	});
});
