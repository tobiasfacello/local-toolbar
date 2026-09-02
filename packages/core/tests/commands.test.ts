import { describe, expect, it, vi } from 'vitest';
import {
	createCommands,
	matchScore,
	searchCommands,
	SECTIONS,
	type Command,
	type CommandDeps,
} from '../src/ui/commands.js';

const stubDeps = (overrides: Partial<CommandDeps> = {}): CommandDeps => ({
	toggleInspector: vi.fn(),
	inspectorActive: () => false,
	toggleFreeze: vi.fn(),
	toggleInspectPanel: vi.fn(),
	toggleMeasure: () => {},
	measuring: () => false,
	toggleRulers: vi.fn(),
	toggleXray: vi.fn(),
	toggleGuiding: vi.fn(),
	copyGuide: vi.fn(),
	clearGuides: vi.fn(),
	selectedGuideCount: () => 0,
	pickColor: vi.fn(),
	colorPickerAvailable: () => false,
	toggleCaptureRegion: vi.fn(),
	toggleComments: vi.fn(),
	openCommentCount: () => 0,
	runAudit: vi.fn(),
	findingCount: () => 0,
	inspectOpenGraph: vi.fn(),
	openInEditor: vi.fn(),
	hasSource: () => false,
	copyContext: vi.fn(),
	hasContext: () => false,
	copyFindings: vi.fn(),
	selectionCount: () => 0,
	clearSelection: vi.fn(),
	hide: vi.fn(),
	disableForSession: vi.fn(),
	disableForOrigin: vi.fn(),
	...overrides,
});

const fake = (title: string, aliases: string[] = []): Command => ({
	id: title,
	title,
	aliases,
	section: 'inspección',
	icon: 'crosshair',
	quick: false,
	enabled: () => true,
	run: () => {},
});

describe('matchScore', () => {
	it('matches a subsequence, not just a prefix', () => {
		expect(matchScore('Open Graph', 'og')).not.toBe(null);
		expect(matchScore('Open Graph', 'ograph')).not.toBe(null);
	});

	it('rejects letters that are not there, and out of order', () => {
		expect(matchScore('Open Graph', 'ozz')).toBe(null);
		expect(matchScore('Open Graph', 'go')).toBe(null);
	});

	it('ignores case and accents in the query', () => {
		expect(matchScore('Inspección', 'inspeccion')).not.toBe(null);
		expect(matchScore('Inspección', 'INSPECCIÓN')).not.toBe(null);
	});

	it('scores an earlier match better than a later one', () => {
		// Both contain the letter; only the position differs. That is the whole
		// ranking rule, so the example has to isolate it.
		expect(matchScore('Freeze', 'f')).toBe(0);
		expect(matchScore('Perfil', 'f')).toBe(3);
	});

	it('gives an empty query a free pass', () => {
		expect(matchScore('anything', '')).toBe(0);
	});
});

describe('searchCommands', () => {
	it('returns everything, in order, for an empty query', () => {
		const commands = [fake('Inspector'), fake('Freeze')];
		expect(searchCommands(commands, '').map((c) => c.title)).toEqual(['Inspector', 'Freeze']);
	});

	it('drops what does not match', () => {
		const commands = [fake('Inspector'), fake('Freeze')];
		expect(searchCommands(commands, 'zz')).toEqual([]);
	});

	it('finds a command through its alias', () => {
		const commands = [fake('Open Graph', ['metadata', 'seo'])];
		expect(searchCommands(commands, 'seo')).toHaveLength(1);
	});

	it('ranks the better match first', () => {
		// Both match, so this proves the ordering rather than the filtering.
		const commands = [fake('Perfil'), fake('Freeze')];
		expect(searchCommands(commands, 'f').map((c) => c.title)).toEqual(['Freeze', 'Perfil']);
	});
});

describe('createCommands', () => {
	it('puts every command in a known section', () => {
		for (const command of createCommands(stubDeps())) {
			expect(SECTIONS).toContain(command.section);
		}
	});

	it('gives every command a unique id', () => {
		const ids = createCommands(stubDeps()).map((c) => c.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	it('disables opening the editor when nothing has a source', () => {
		const command = createCommands(stubDeps()).find((c) => c.id === 'open-editor');
		expect(command?.enabled()).toBe(false);
		expect(command?.disabledReason).toBeTruthy();
	});

	it('enables opening the editor once something does', () => {
		const deps = stubDeps({ hasSource: () => true });
		expect(createCommands(deps).find((c) => c.id === 'open-editor')?.enabled()).toBe(true);
	});

	it('runs the dependency it belongs to', () => {
		const runAudit = vi.fn();
		const deps = stubDeps({ runAudit });
		createCommands(deps).find((c) => c.id === 'a11y')?.run();
		expect(runAudit).toHaveBeenCalledTimes(1);
	});

	it('counts open comments on the comment command', () => {
		const deps = stubDeps({ openCommentCount: () => 4 });
		expect(createCommands(deps).find((c) => c.id === 'comment')?.badge?.()).toBe(4);
	});

	it('reports no badge rather than a zero', () => {
		// A badge reading 0 is noise; the absence of one says the same thing.
		expect(createCommands(stubDeps()).find((c) => c.id === 'comment')?.badge?.()).toBe(null);
	});

	it('marks a handful as quick, not all of them', () => {
		const commands = createCommands(stubDeps());
		const quick = commands.filter((c) => c.quick);
		expect(quick.length).toBeGreaterThan(0);
		expect(quick.length).toBeLessThan(commands.length);
	});

	it('offers the measure command in the medición section', () => {
		const commands = createCommands(stubDeps());
		const measure = commands.find((command) => command.id === 'measure');

		expect(measure?.section).toBe('medición');
		expect(measure?.shortcut).toBe('M');
	});

	it('disables measuring until the inspector is on, like freeze', () => {
		const command = createCommands(stubDeps()).find((c) => c.id === 'measure');
		expect(command?.enabled()).toBe(false);
		expect(command?.disabledReason).toBeTruthy();
	});

	it('enables measuring once the inspector is active', () => {
		const deps = stubDeps({ inspectorActive: () => true });
		expect(createCommands(deps).find((c) => c.id === 'measure')?.enabled()).toBe(true);
	});

	it('runs toggleMeasure for the measure command', () => {
		const toggleMeasure = vi.fn();
		const deps = stubDeps({ toggleMeasure });
		createCommands(deps).find((c) => c.id === 'measure')?.run();
		expect(toggleMeasure).toHaveBeenCalledTimes(1);
	});

	// `T` is in `SHORTCUTS` and the README but was missing from the palette —
	// every other instrument (G, R, X, S, P) already has a row here.
	it('offers the inspect panel on T, gated on the inspector like measure', () => {
		const disabled = createCommands(stubDeps()).find((c) => c.id === 'inspect-panel');
		expect(disabled?.section).toBe('inspección');
		expect(disabled?.shortcut).toBe('T');
		expect(disabled?.enabled()).toBe(false);

		const enabled = createCommands(stubDeps({ inspectorActive: () => true })).find(
			(c) => c.id === 'inspect-panel',
		);
		expect(enabled?.enabled()).toBe(true);
	});

	it('runs toggleInspectPanel for the inspect panel command', () => {
		const toggleInspectPanel = vi.fn();
		const deps = stubDeps({ toggleInspectPanel });
		createCommands(deps).find((c) => c.id === 'inspect-panel')?.run();
		expect(toggleInspectPanel).toHaveBeenCalledTimes(1);
	});

	it('offers rulers in the medición section on R, gated on the inspector like measure', () => {
		const disabled = createCommands(stubDeps()).find((c) => c.id === 'rulers');
		expect(disabled?.section).toBe('medición');
		expect(disabled?.shortcut).toBe('R');
		expect(disabled?.enabled()).toBe(false);

		const enabled = createCommands(stubDeps({ inspectorActive: () => true })).find(
			(c) => c.id === 'rulers',
		);
		expect(enabled?.enabled()).toBe(true);
	});

	it('runs toggleRulers for the rulers command', () => {
		const toggleRulers = vi.fn();
		const deps = stubDeps({ toggleRulers });
		createCommands(deps).find((c) => c.id === 'rulers')?.run();
		expect(toggleRulers).toHaveBeenCalledTimes(1);
	});

	it('offers x-ray on X, gated on the inspector like measure', () => {
		const disabled = createCommands(stubDeps()).find((c) => c.id === 'xray');
		expect(disabled?.shortcut).toBe('X');
		expect(disabled?.enabled()).toBe(false);

		const enabled = createCommands(stubDeps({ inspectorActive: () => true })).find(
			(c) => c.id === 'xray',
		);
		expect(enabled?.enabled()).toBe(true);
	});

	it('runs toggleXray for the xray command', () => {
		const toggleXray = vi.fn();
		const deps = stubDeps({ toggleXray });
		createCommands(deps).find((c) => c.id === 'xray')?.run();
		expect(toggleXray).toHaveBeenCalledTimes(1);
	});

	it('offers guides on G, gated on the inspector like measure', () => {
		const disabled = createCommands(stubDeps()).find((c) => c.id === 'guides');
		expect(disabled?.section).toBe('medición');
		expect(disabled?.shortcut).toBe('G');
		expect(disabled?.enabled()).toBe(false);

		const enabled = createCommands(stubDeps({ inspectorActive: () => true })).find(
			(c) => c.id === 'guides',
		);
		expect(enabled?.enabled()).toBe(true);
	});

	it('runs toggleGuiding for the guides command', () => {
		const toggleGuiding = vi.fn();
		const deps = stubDeps({ toggleGuiding });
		createCommands(deps).find((c) => c.id === 'guides')?.run();
		expect(toggleGuiding).toHaveBeenCalledTimes(1);
	});

	it('disables copying and clearing guides until one is selected', () => {
		const commands = createCommands(stubDeps({ selectedGuideCount: () => 0 }));
		expect(commands.find((c) => c.id === 'copy-guide')?.enabled()).toBe(false);
		expect(commands.find((c) => c.id === 'clear-guides')?.enabled()).toBe(false);

		const enabled = createCommands(stubDeps({ selectedGuideCount: () => 1 }));
		expect(enabled.find((c) => c.id === 'copy-guide')?.enabled()).toBe(true);
		expect(enabled.find((c) => c.id === 'clear-guides')?.enabled()).toBe(true);
	});

	it('badges clear-guides with the selected count, but not copy-guide', () => {
		const commands = createCommands(stubDeps({ selectedGuideCount: () => 2 }));
		expect(commands.find((c) => c.id === 'clear-guides')?.badge?.()).toBe(2);
		expect(commands.find((c) => c.id === 'copy-guide')?.badge).toBeUndefined();
	});

	it('runs copyGuide and clearGuides for their own commands', () => {
		const copyGuide = vi.fn();
		const clearGuides = vi.fn();
		const deps = stubDeps({ copyGuide, clearGuides, selectedGuideCount: () => 1 });
		const commands = createCommands(deps);
		commands.find((c) => c.id === 'copy-guide')?.run();
		commands.find((c) => c.id === 'clear-guides')?.run();
		expect(copyGuide).toHaveBeenCalledTimes(1);
		expect(clearGuides).toHaveBeenCalledTimes(1);
	});

	it('gates the colour picker on browser support, not the inspector', () => {
		// Unlike measure/rulers/x-ray/guides above: the native picker has
		// nothing to do with hover tracking, so an inspector that is off must
		// not be why this command is greyed out.
		const disabled = createCommands(stubDeps({ colorPickerAvailable: () => false })).find(
			(c) => c.id === 'pick-color',
		);
		expect(disabled?.shortcut).toBe('P');
		expect(disabled?.enabled()).toBe(false);
		expect(disabled?.disabledReason).toBeTruthy();

		const enabled = createCommands(
			stubDeps({ colorPickerAvailable: () => true, inspectorActive: () => false }),
		).find((c) => c.id === 'pick-color');
		expect(enabled?.enabled()).toBe(true);
	});

	it('runs pickColor for the colour picker command', () => {
		const pickColor = vi.fn();
		const deps = stubDeps({ pickColor, colorPickerAvailable: () => true });
		createCommands(deps).find((c) => c.id === 'pick-color')?.run();
		expect(pickColor).toHaveBeenCalledTimes(1);
	});

	it('offers region capture on S, gated on the inspector like measure', () => {
		const disabled = createCommands(stubDeps()).find((c) => c.id === 'capture-region');
		expect(disabled?.section).toBe('medición');
		expect(disabled?.shortcut).toBe('S');
		expect(disabled?.enabled()).toBe(false);

		const enabled = createCommands(stubDeps({ inspectorActive: () => true })).find(
			(c) => c.id === 'capture-region',
		);
		expect(enabled?.enabled()).toBe(true);
	});

	it('runs toggleCaptureRegion for the capture-region command', () => {
		const toggleCaptureRegion = vi.fn();
		const deps = stubDeps({ toggleCaptureRegion });
		createCommands(deps).find((c) => c.id === 'capture-region')?.run();
		expect(toggleCaptureRegion).toHaveBeenCalledTimes(1);
	});
});
