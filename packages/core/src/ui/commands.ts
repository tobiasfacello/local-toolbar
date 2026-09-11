import type { IconName } from './icons.js';

export type CommandSection = 'inspección' | 'medición' | 'colaboración' | 'diagnóstico' | 'toolbar';

export const SECTIONS: readonly CommandSection[] = [
	'inspección',
	'medición',
	'colaboración',
	'diagnóstico',
	'toolbar',
];

export interface Command {
	id: string;
	title: string;
	/** Extra words the search should find this by. */
	aliases: string[];
	section: CommandSection;
	icon: IconName;
	shortcut?: string;
	/** Shown in the row of round buttons at the top of the palette. */
	quick: boolean;
	/** A count beside the title, or null for nothing. */
	badge?: () => number | null;
	enabled: () => boolean;
	/** Why it is greyed out. Required whenever `enabled` can return false. */
	disabledReason?: string;
	run: () => void;
}

/**
 * Everything the palette needs from the rest of the overlay.
 *
 * Accessors and actions rather than the stores themselves: the catalogue does
 * not need to know that a selection lives in one store and a finding in
 * another, and this shape is what makes it testable with plain stubs.
 */
export interface CommandDeps {
	toggleInspector: () => void;
	inspectorActive: () => boolean;
	toggleFreeze: () => void;
	/** What `T` runs: opens the box-model/typography/color panel for whatever is hovered, or closes it on a second press. */
	toggleInspectPanel: () => void;
	toggleMeasure: () => void;
	measuring: () => boolean;
	toggleRulers: () => void;
	toggleXray: () => void;
	toggleGuiding: () => void;
	copyGuide: () => void;
	clearGuides: () => void;
	/** The number of guides currently selected — gates both `copyGuide` and `clearGuides`. */
	selectedGuideCount: () => number;
	pickColor: () => void;
	/** Whether this browser has an `EyeDropper` to open — Firefox and Safari do not. */
	colorPickerAvailable: () => boolean;
	toggleCaptureRegion: () => void;
	toggleComments: () => void;
	openCommentCount: () => number;
	runAudit: () => void;
	findingCount: () => number;
	inspectOpenGraph: () => void;
	openInEditor: () => void;
	hasSource: () => boolean;
	copyContext: () => void;
	hasContext: () => boolean;
	copyFindings: () => void;
	selectionCount: () => number;
	clearSelection: () => void;
	hide: () => void;
	disableForSession: () => void;
	disableForOrigin: () => void;
}

/**
 * Folds accents so `inspeccion` finds `Inspección`, which is how people type.
 *
 * The range is written escaped on purpose: combining marks are invisible in an
 * editor, and a literal one is impossible to review or to notice going missing.
 */
const fold = (value: string): string =>
	value
		.toLowerCase()
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '');

/**
 * Subsequence match, scored by how early the letters land.
 *
 * Lower is better. No library: the catalogue is a dozen entries and ranking by
 * position is enough to put the obvious answer first.
 */
export const matchScore = (haystack: string, needle: string): number | null => {
	const query = fold(needle);
	if (query.length === 0) return 0;
	const target = fold(haystack);
	let score = 0;
	let cursor = 0;
	for (const character of query) {
		const found = target.indexOf(character, cursor);
		if (found === -1) return null;
		score += found;
		cursor = found + 1;
	}
	return score;
};

export const searchCommands = (commands: Command[], query: string): Command[] => {
	if (query.trim().length === 0) return commands;
	const scored: Array<{ command: Command; score: number; order: number }> = [];
	commands.forEach((command, order) => {
		const scores = [command.title, ...command.aliases]
			.map((candidate) => matchScore(candidate, query))
			.filter((value): value is number => value !== null);
		if (scores.length > 0) {
			scored.push({ command, score: Math.min(...scores), order });
		}
	});
	// The original order breaks ties, so equal matches keep the section grouping
	// the catalogue was written in rather than shuffling between keystrokes.
	scored.sort((a, b) => a.score - b.score || a.order - b.order);
	return scored.map((entry) => entry.command);
};

/** A count, or null when there is nothing worth showing. Zero is not worth showing. */
const countOrNull = (value: number): number | null => (value > 0 ? value : null);

export const createCommands = (deps: CommandDeps): Command[] => [
	{
		id: 'inspector',
		title: 'Inspector',
		aliases: ['inspeccionar', 'elemento', 'componente'],
		section: 'inspección',
		icon: 'crosshair',
		shortcut: 'Alt+A',
		quick: true,
		enabled: () => true,
		run: deps.toggleInspector,
	},
	{
		id: 'freeze',
		title: 'Freeze',
		aliases: ['congelar', 'hover', 'pausar'],
		section: 'inspección',
		icon: 'snowflake',
		shortcut: 'F',
		quick: true,
		enabled: deps.inspectorActive,
		disabledReason: 'Necesita el inspector encendido',
		run: deps.toggleFreeze,
	},
	{
		id: 'inspect-panel',
		title: 'Panel de inspección',
		aliases: ['tamaño', 'tipografía', 'color', 'contraste', 'box model'],
		section: 'inspección',
		icon: 'ruler',
		shortcut: 'T',
		quick: false,
		// Same reasoning as freeze: nothing to inspect until the inspector is on.
		enabled: deps.inspectorActive,
		disabledReason: 'Necesita el inspector encendido',
		run: deps.toggleInspectPanel,
	},
	{
		id: 'open-editor',
		title: 'Abrir en el editor',
		aliases: ['código', 'archivo', 'source'],
		section: 'inspección',
		icon: 'editor',
		quick: false,
		enabled: deps.hasSource,
		disabledReason: 'Nada seleccionado tiene un archivo',
		run: deps.openInEditor,
	},
	{
		id: 'copy-context',
		title: 'Copiar el contexto',
		aliases: ['portapapeles', 'agente', 'pegar'],
		section: 'inspección',
		icon: 'copy',
		shortcut: '⌘C',
		quick: false,
		enabled: deps.hasContext,
		disabledReason: 'Nada seleccionado',
		run: deps.copyContext,
	},
	{
		id: 'clear-selection',
		title: 'Limpiar la selección',
		aliases: ['deseleccionar', 'vaciar'],
		section: 'inspección',
		icon: 'layers',
		quick: false,
		badge: () => countOrNull(deps.selectionCount()),
		enabled: () => deps.selectionCount() > 0,
		disabledReason: 'No hay nada seleccionado',
		run: deps.clearSelection,
	},
	{
		id: 'measure',
		title: 'Medir',
		aliases: ['medición', 'distancia', 'box model', 'gap', 'regla'],
		section: 'medición',
		icon: 'ruler',
		shortcut: 'M',
		quick: true,
		// Same reasoning as freeze: without a hovered element there is nothing to
		// draw the box model over, and hover only tracks while the inspector is on.
		enabled: deps.inspectorActive,
		disabledReason: 'Necesita el inspector encendido',
		run: deps.toggleMeasure,
	},
	{
		id: 'rulers',
		title: 'Reglas',
		aliases: ['regla', 'pixels', 'grid', 'medidas'],
		section: 'medición',
		icon: 'ruler',
		shortcut: 'R',
		quick: false,
		// Same reasoning as freeze and measure: nothing worth drawing until the
		// inspector is on.
		enabled: deps.inspectorActive,
		disabledReason: 'Necesita el inspector encendido',
		run: deps.toggleRulers,
	},
	{
		id: 'xray',
		title: 'X-ray',
		aliases: ['rayos x', 'estructura', 'outline', 'dom'],
		section: 'medición',
		icon: 'layers',
		shortcut: 'X',
		quick: false,
		enabled: deps.inspectorActive,
		disabledReason: 'Necesita el inspector encendido',
		run: deps.toggleXray,
	},
	{
		id: 'guides',
		title: 'Guías',
		aliases: ['guía', 'alinear', 'alineación', 'snap', 'línea guía'],
		section: 'medición',
		icon: 'pencil',
		shortcut: 'G',
		quick: false,
		// Same reasoning as freeze, measure, rulers and x-ray: nothing worth
		// placing until the inspector is on.
		enabled: deps.inspectorActive,
		disabledReason: 'Necesita el inspector encendido',
		run: deps.toggleGuiding,
	},
	{
		id: 'copy-guide',
		title: 'Copiar la guía',
		aliases: ['reporte', 'offset', 'agente', 'alineación'],
		section: 'medición',
		icon: 'copy',
		quick: false,
		enabled: () => deps.selectedGuideCount() > 0,
		disabledReason: 'Necesita una guía seleccionada',
		run: deps.copyGuide,
	},
	{
		id: 'clear-guides',
		title: 'Limpiar las guías',
		// Parallels 'clear-selection': Backspace already does this from the
		// keyboard, but had no palette-discoverable equivalent of its own.
		aliases: ['borrar', 'quitar', 'deseleccionar'],
		section: 'medición',
		icon: 'trash',
		quick: false,
		badge: () => countOrNull(deps.selectedGuideCount()),
		enabled: () => deps.selectedGuideCount() > 0,
		disabledReason: 'No hay guías seleccionadas',
		run: deps.clearGuides,
	},
	{
		id: 'pick-color',
		title: 'Selector de color',
		aliases: ['color', 'eyedropper', 'cuentagotas', 'hex', 'muestra', 'paleta'],
		section: 'medición',
		icon: 'pipette',
		shortcut: 'P',
		quick: false,
		// Purely a browser-capability gate, not `inspectorActive` like its
		// siblings above — even though the `P` key itself now sits below the
		// inspector gate in `bootstrap.ts`. The two are not the same hazard: a
		// bare letter can fire on a page nobody was inspecting, while a palette
		// row is a deliberate invocation, and a pick with no hover still copies
		// its hex (it only loses the contrast line the hovered background adds).
		// 'a11y' below draws the same distinction — `A` needs the inspector, its
		// row does not.
		enabled: deps.colorPickerAvailable,
		disabledReason: 'No disponible en este navegador',
		run: deps.pickColor,
	},
	{
		id: 'capture-region',
		title: 'Capturar una región',
		aliases: ['screenshot', 'captura', 'imagen', 'recorte'],
		section: 'medición',
		icon: 'scan',
		shortcut: 'S',
		quick: false,
		// Same reasoning as measure/rulers/x-ray/guides: arms the next drag,
		// which only means anything with the inspector on.
		enabled: deps.inspectorActive,
		disabledReason: 'Necesita el inspector encendido',
		run: deps.toggleCaptureRegion,
	},
	{
		id: 'comment',
		title: 'Comentar',
		aliases: ['comentario', 'nota', 'feedback'],
		section: 'colaboración',
		icon: 'comment',
		shortcut: 'C',
		quick: true,
		badge: () => countOrNull(deps.openCommentCount()),
		enabled: () => true,
		run: deps.toggleComments,
	},
	{
		id: 'a11y',
		title: 'Audit',
		aliases: [
			'a11y',
			'accesibilidad',
			'axe',
			'wcag',
			'layout',
			'espaciado',
			'alineación',
			'tipografía',
			'escala',
		],
		section: 'diagnóstico',
		icon: 'accessibility',
		shortcut: 'A',
		quick: true,
		badge: () => countOrNull(deps.findingCount()),
		enabled: () => true,
		run: deps.runAudit,
	},
	{
		id: 'open-graph',
		title: 'Open Graph',
		aliases: ['og', 'metadata', 'seo', 'preview'],
		section: 'diagnóstico',
		icon: 'image',
		shortcut: 'O',
		quick: true,
		enabled: () => true,
		run: deps.inspectOpenGraph,
	},
	{
		id: 'copy-findings',
		title: 'Copiar los hallazgos',
		aliases: ['problemas', 'issues', 'reporte'],
		section: 'diagnóstico',
		icon: 'copy',
		shortcut: '⌘⇧C',
		quick: false,
		enabled: () => deps.findingCount() > 0,
		disabledReason: 'Todavía no corriste ningún audit',
		run: deps.copyFindings,
	},
	{
		id: 'hide',
		title: 'Esconder la toolbar',
		aliases: ['ocultar', 'screenshot'],
		section: 'toolbar',
		icon: 'hide',
		shortcut: '⌘.',
		quick: false,
		enabled: () => true,
		run: deps.hide,
	},
	{
		id: 'disable-session',
		title: 'Deshabilitar en esta sesión',
		aliases: ['apagar', 'off'],
		section: 'toolbar',
		icon: 'power',
		quick: false,
		enabled: () => true,
		run: deps.disableForSession,
	},
	{
		id: 'disable-origin',
		title: `Deshabilitar en ${location.host}`,
		aliases: ['apagar', 'origen', 'siempre'],
		section: 'toolbar',
		icon: 'power',
		quick: false,
		enabled: () => true,
		run: deps.disableForOrigin,
	},
];
