import { guard } from '../guard.js';
import { createTrial, type Trial } from '../tweak/trial.js';
import { element } from './dom.js';
import { icon, type IconName } from './icons.js';

interface NumberRow {
	label: string;
	/** Property and what it is called when several share a row. */
	properties: Array<[property: string, name: string]>;
	unit: 'px' | '';
	min?: number;
	max?: number;
	step?: string;
}

const sides = (property: string): Array<[string, string]> => [
	[`${property}-top`, 'arriba'],
	[`${property}-right`, 'derecha'],
	[`${property}-bottom`, 'abajo'],
	[`${property}-left`, 'izquierda'],
];

const NUMBERS: NumberRow[] = [
	{ label: 'Tamaño', properties: [['width', 'ancho'], ['height', 'alto']], unit: 'px', min: 0 },
	{ label: 'Padding', properties: sides('padding'), unit: 'px', min: 0 },
	{ label: 'Margin', properties: sides('margin'), unit: 'px' },
	{ label: 'Gap', properties: [['row-gap', 'filas'], ['column-gap', 'columnas']], unit: 'px', min: 0 },
	{ label: 'Radio', properties: [['border-radius', 'esquinas']], unit: 'px', min: 0 },
	{ label: 'Letra', properties: [['font-size', 'tamaño']], unit: 'px', min: 1 },
	{ label: 'Peso', properties: [['font-weight', 'peso']], unit: '', min: 100, max: 1000, step: '100' },
];

const COLORS: Array<[property: string, label: string]> = [
	['color', 'Texto'],
	['background-color', 'Fondo'],
];

/**
 * Any CSS colour as the `#rrggbb` a colour input accepts, or null if invisible.
 *
 * Painted and read back rather than parsed: computed values come as `oklch()`,
 * `color-mix()` results and whatever comes next, and the browser reads them all.
 */
const toHex = (color: string): string | null => {
	try {
		const canvas = document.createElement('canvas');
		canvas.width = 1;
		canvas.height = 1;
		const context = canvas.getContext('2d');
		if (!context) return null;
		context.fillStyle = color;
		context.fillRect(0, 0, 1, 1);
		const [red = 0, green = 0, blue = 0, alpha = 0] = context.getImageData(0, 0, 1, 1).data;
		if (alpha === 0) return null;
		return `#${[red, green, blue].map((part) => part.toString(16).padStart(2, '0')).join('')}`;
	} catch {
		return null;
	}
};

export interface TweakHandlers {
	/** The element changed on the page, so whatever is drawn around it is stale. */
	onChange(): void;
	onSubmit(): void;
}

/** The controls for trying changes on one element. Holds the trial until it is taken. */
export const createTweakView = (handlers: TweakHandlers) => {
	const root = element('div', 'lt-tweaks');
	root.hidden = true;

	let trial: Trial | null = null;
	/** One per control: puts the value the page has right now into it. */
	const refreshers: Array<(computed: CSSStyleDeclaration) => void> = [];

	const apply = (change: (current: Trial) => void): void => {
		if (!trial) return;
		change(trial);
		handlers.onChange();
	};

	const addRow = (label: string, controls: HTMLElement[]): HTMLElement => {
		const row = element('div', 'lt-tweak-row');
		const group = element('div', 'lt-tweak-controls');
		group.append(...controls);
		row.append(element('span', 'lt-tweak-label', label), group);
		root.append(row);
		return row;
	};

	for (const { label, properties, unit, min, max, step } of NUMBERS) {
		const row = addRow(
			label,
			properties.map(([property, name]) => {
				const input = element('input', 'lt-tweak-input');
				input.type = 'number';
				input.step = step ?? 'any';
				if (min !== undefined) input.min = String(min);
				if (max !== undefined) input.max = String(max);
				input.setAttribute('aria-label', `${label}: ${name}`);
				input.title = property;
				// Coming to a field is to give it another value, not to add digits to this one.
				input.addEventListener('focus', () => input.select());
				input.addEventListener(
					'input',
					guard(() =>
						apply((current) =>
							current.setStyle(
								property,
								// Empty means "as it was". So does a value CSS would drop:
								// asking for something the page never showed would be a lie.
								input.value !== '' && input.checkValidity()
									? `${input.valueAsNumber}${unit}`
									: null,
							),
						),
					),
				);
				refreshers.push((computed) => {
					const value = computed.getPropertyValue(property);
					// `auto`, `normal`, `50%` have no number to show, only to replace.
					const plain = /^-?[\d.]+(px)?$/.test(value);
					input.value = plain ? String(Number(Number.parseFloat(value).toFixed(2))) : '';
					input.placeholder = plain ? '' : value;
				});
				return input;
			}),
		);
		if (label === 'Gap') {
			refreshers.push((computed) => {
				row.hidden = !/flex|grid/.test(computed.display);
			});
		}
	}

	addRow(
		'Color',
		COLORS.map(([property, label]) => {
			const wrap = element('label', 'lt-tweak-color', label);
			const input = element('input');
			input.type = 'color';
			input.addEventListener(
				'input',
				guard(() => {
					delete wrap.dataset.empty;
					apply((current) => current.setStyle(property, input.value));
				}),
			);
			refreshers.push((computed) => {
				const hex = toHex(computed.getPropertyValue(property));
				input.value = hex ?? '#000000';
				if (hex) delete wrap.dataset.empty;
				else wrap.dataset.empty = '';
			});
			wrap.prepend(input);
			return wrap;
		}),
	);

	const text = element('textarea', 'lt-tweak-input');
	text.rows = 2;
	text.setAttribute('aria-label', 'Texto');
	text.addEventListener('input', guard(() => apply((current) => current.setText(text.value))));
	const textRow = addRow('Texto', [text]);

	const mover = (name: IconName, label: string, delta: -1 | 1): HTMLButtonElement => {
		const button = element('button', 'lt-icon-button');
		button.type = 'button';
		button.innerHTML = icon(name);
		button.setAttribute('aria-label', label);
		button.title = label;
		button.addEventListener('click', guard(() => apply((current) => current.move(delta))));
		return button;
	};
	const reset = element('button', 'lt-button', 'Restablecer');
	reset.type = 'button';
	const orderRow = addRow('Orden', [
		mover('up', 'Mover antes', -1),
		mover('down', 'Mover después', 1),
	]);
	root.append(reset);

	const refresh = (): void => {
		if (!trial) return;
		const computed = getComputedStyle(trial.element);
		for (const update of refreshers) update(computed);
		textRow.hidden = trial.text === null;
		text.value = trial.text ?? '';
		orderRow.hidden = !trial.canMove;
	};

	reset.addEventListener(
		'click',
		guard(() => {
			apply((current) => current.revert());
			refresh();
		}),
	);

	root.addEventListener(
		'keydown',
		guard((event: KeyboardEvent) => {
			// Buttons keep Enter: there it means press, not send.
			if (event.key !== 'Enter' || event.shiftKey || event.target instanceof HTMLButtonElement) {
				return;
			}
			event.preventDefault();
			handlers.onSubmit();
		}),
	);

	// A host transition moves the element after the change that started it.
	const onTransitionEnd = (): void => handlers.onChange();

	const release = (): void => {
		trial?.element.removeEventListener('transitionend', onTransitionEnd);
		trial = null;
	};

	const dirty = (): boolean => (trial?.changes().length ?? 0) > 0;

	const discard = (): void => {
		const changed = dirty();
		trial?.dispose();
		release();
		if (changed) handlers.onChange();
	};

	return {
		root,
		open: (target: Element): void => {
			if (trial?.element === target) return;
			discard();
			trial = createTrial(target);
			target.addEventListener('transitionend', onTransitionEnd);
			refresh();
		},
		/** Takes every change off the page. */
		discard,
		dirty,
		/** Hands the trial over with its changes still on the page, or null if there are none. */
		take: (): Trial | null => {
			const taken = trial;
			if (!taken || taken.changes().length === 0) return null;
			release();
			return taken;
		},
	};
};
