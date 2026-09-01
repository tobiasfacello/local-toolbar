import { createEffect, onCleanup, type Accessor } from 'solid-js';
import type { ColorReading } from '../measure/color.js';
import type { BoxModel, EdgeSizes } from '../measure/types.js';
import type { Typography, TypographyValue } from '../measure/typography.js';
import { element } from './dom.js';
import { icon } from './icons.js';
import type { Panel } from './panels-view.js';

/** One read of each instrument, for one element — what pressing `T` hands the panel. */
export interface InspectReading {
	box: BoxModel;
	typography: Typography;
	color: ColorReading;
}

export interface InspectSource {
	panel: Accessor<Panel>;
	close: () => void;
	reading: Accessor<InspectReading | null>;
}

/** Typographic rows in the order a developer scans them: size before family. */
const TYPOGRAPHY_ROWS: Array<{ key: keyof Omit<Typography, 'sample'>; label: string }> = [
	{ key: 'fontSize', label: 'Tamaño' },
	{ key: 'fontWeight', label: 'Peso' },
	{ key: 'lineHeight', label: 'Interlineado' },
	{ key: 'letterSpacing', label: 'Espaciado' },
	{ key: 'fontFamily', label: 'Familia' },
];

const px = (value: number): string => `${Math.round(value)}px`;

/** CSS shorthand order — top right bottom left — since that is what the edges describe. */
const edgesText = (edges: EdgeSizes): string =>
	[edges.top, edges.right, edges.bottom, edges.left].map(px).join(' ');

const WCAG_AA = 4.5;
const WCAG_AAA = 7;

export const createInspectPanel = (source: InspectSource, root: ShadowRoot) => {
	const closeButton = (): HTMLButtonElement => {
		const button = element('button', 'lt-icon-button');
		button.type = 'button';
		button.innerHTML = icon('close');
		button.setAttribute('aria-label', 'Cerrar');
		button.addEventListener('click', source.close);
		return button;
	};

	const sheet = element('div', 'lt-sheet');
	sheet.hidden = true;
	sheet.setAttribute('role', 'dialog');
	const head = element('div', 'lt-sheet-head');
	head.append(element('h2', 'lt-sheet-title', 'Inspección'), closeButton());

	// ------------------------------------------------------------------ size
	const sizeGroup = element('section', 'lt-inspect-group');
	const sizeLine = element('p', 'lt-inspect-size');
	const edgesList = element('dl', 'lt-keys');
	sizeGroup.append(element('h3', 'lt-inspect-heading', 'Tamaño'), sizeLine, edgesList);

	// ------------------------------------------------------------ typography
	const typeGroup = element('section', 'lt-inspect-group');
	const typeRows = element('div', 'lt-inspect-rows');
	const sample = element('p', 'lt-inspect-sample');
	typeGroup.append(element('h3', 'lt-inspect-heading', 'Tipografía'), typeRows, sample);

	// ----------------------------------------------------------------- color
	const colorGroup = element('section', 'lt-inspect-group');
	const colorRows = element('div', 'lt-inspect-rows');
	colorGroup.append(element('h3', 'lt-inspect-heading', 'Color'), colorRows);

	sheet.append(head, sizeGroup, typeGroup, colorGroup);
	root.append(sheet);

	/**
	 * A row that already resolved to a token (`via`) says so quietly — it is
	 * the correct state. A row that only `matches` a token is the opposite: the
	 * value is typed by hand and the design system already has a name for it,
	 * which is the one finding this panel exists to surface. It gets the same
	 * red the audits use for a real problem, not a footnote's styling.
	 */
	const typographyRow = (label: string, value: TypographyValue): HTMLDivElement => {
		const row = element('div', 'lt-inspect-row');
		row.append(
			element('span', 'lt-inspect-label', label),
			element('span', 'lt-inspect-value', value.value),
		);
		if (value.via) {
			row.append(element('span', 'lt-inspect-token', value.via));
		} else if (value.matches) {
			const token = element('span', 'lt-inspect-token', `${value.matches} sin usar`);
			token.dataset.state = 'unused';
			row.append(token);
		}
		return row;
	};

	const colorRow = (label: string, hex: string): HTMLDivElement => {
		const row = element('div', 'lt-inspect-row');
		const swatch = element('span', 'lt-inspect-swatch');
		swatch.style.backgroundColor = hex;
		row.append(
			element('span', 'lt-inspect-label', label),
			swatch,
			element('span', 'lt-inspect-value', hex),
		);
		return row;
	};

	createEffect(() => {
		sheet.hidden = source.panel() !== 'inspect';
	});

	createEffect(() => {
		if (source.panel() !== 'inspect') return;
		const reading = source.reading();
		if (!reading) return;
		const { box, typography, color } = reading;

		sizeLine.textContent = `${Math.round(box.border.width)} × ${Math.round(box.border.height)}`;
		edgesList.replaceChildren(
			element('dt', undefined, 'Margen'),
			element('dd', undefined, edgesText(box.edges.margin)),
			element('dt', undefined, 'Borde'),
			element('dd', undefined, edgesText(box.edges.border)),
			element('dt', undefined, 'Padding'),
			element('dd', undefined, edgesText(box.edges.padding)),
		);

		typeRows.replaceChildren(
			...TYPOGRAPHY_ROWS.map(({ key, label }) => typographyRow(label, typography[key])),
		);
		sample.textContent = typography.sample ? `«${typography.sample}»` : '(sin texto propio)';

		const passesAA = color.contrast >= WCAG_AA;
		const passesAAA = color.contrast >= WCAG_AAA;
		const contrastRow = element('div', 'lt-inspect-row');
		const badge = element('span', 'lt-badge', passesAAA ? 'AAA' : passesAA ? 'AA' : 'insuficiente');
		if (!passesAA) badge.dataset.severity = 'critical';
		contrastRow.append(
			element('span', 'lt-inspect-label', 'Contraste'),
			element('span', 'lt-inspect-value', `${Math.round(color.contrast * 100) / 100}:1`),
			badge,
		);

		colorRows.replaceChildren(
			colorRow('Texto', color.foreground),
			colorRow('Fondo', color.background),
			contrastRow,
		);
	});

	onCleanup(() => {
		sheet.remove();
	});
};
