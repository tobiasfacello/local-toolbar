import { buildSelector } from '../comments/anchor.js';
import { previewElement } from '../engine/preview.js';

export interface Change {
	/** A CSS property, or `text` / `order` for the two that are not CSS. */
	property: string;
	from: string;
	to: string;
}

let sequence = 0;

/** The one text node an element holds, or null when its text is not a single run. */
const soleText = (element: Element): Text | null => {
	const [node, ...rest] = element.childNodes;
	return rest.length === 0 && node?.nodeType === Node.TEXT_NODE ? (node as Text) : null;
};

const isLaidOut = (element: Element): boolean =>
	!element.matches('script, style, template, link, [data-local-toolbar]');

/**
 * Changes tried on one element, and the way back out of them.
 *
 * Styles live in a stylesheet of their own rather than inline, because React
 * owns the `style` attribute. If the agent writes the very value that was tried,
 * putting the previous inline value back would overwrite the new code with the
 * old one. Dropping a rule never touches anything the host wrote.
 *
 * Text and order have no such layer: they change the host's own nodes. So an
 * observer watches for the host touching them again, and once it has, they are
 * its nodes and reverting leaves them alone.
 */
export const createTrial = (element: Element) => {
	// Read before anything moves: this is what the source code still says, which
	// is what an agent greps for and what the pin re-anchors to after a reload.
	const before = { selector: buildSelector(element), preview: previewElement(element) };

	sequence += 1;
	const marker = `data-local-toolbar-trial-${sequence}`;
	const sheet = document.createElement('style');
	const styles = new Map<string, Change>();

	const textNode = soleText(element);
	const originalText = textNode?.data ?? '';
	let ownsText = false;

	const parent = element.parentElement;
	const originalNext = element.nextSibling;
	const siblings = (): Element[] => [...(parent?.children ?? [])].filter(isLaidOut);
	const originalIndex = siblings().indexOf(element);
	const siblingCount = siblings().length;
	let index = originalIndex;
	let ownsOrder = false;

	const settle = (records: MutationRecord[]): void => {
		for (const record of records) {
			if (record.type === 'characterData') ownsText = false;
			else ownsOrder = false;
		}
	};
	const observer = new MutationObserver(settle);
	if (textNode) observer.observe(textNode, { characterData: true });
	if (parent) observer.observe(parent, { childList: true });

	/** Mutates the host's DOM without mistaking our own write for one of its. */
	const write = (mutate: () => void): void => {
		settle(observer.takeRecords());
		mutate();
		observer.takeRecords();
	};

	const paint = (): void => {
		if (styles.size === 0) {
			sheet.remove();
			element.removeAttribute(marker);
			return;
		}
		const rules = [...styles.values()].map(({ property, to }) => `${property}:${to}!important`);
		sheet.textContent = `[${marker}]{${rules.join(';')}}`;
		element.setAttribute(marker, '');
		if (!sheet.isConnected) document.head.append(sheet);
	};

	/** Tries a value; null, or the value it already had, takes the change back. */
	const setStyle = (property: string, value: string | null): void => {
		const from =
			styles.get(property)?.from ?? getComputedStyle(element).getPropertyValue(property);
		if (value === null || value === from) styles.delete(property);
		else styles.set(property, { property, from, to: value });
		paint();
	};

	const setText = (value: string): void => {
		if (!textNode) return;
		write(() => {
			textNode.data = value;
		});
		ownsText = value !== originalText;
	};

	const restoreOrder = (): void => {
		if (!ownsOrder || !parent || element.parentElement !== parent) return;
		write(() => parent.insertBefore(element, originalNext));
		ownsOrder = false;
	};

	const move = (delta: -1 | 1): void => {
		const list = siblings();
		const target = list[list.indexOf(element) + delta];
		if (!parent || !target) return;
		write(() => (delta < 0 ? target.before(element) : target.after(element)));
		ownsOrder = true;
		index = siblings().indexOf(element);
		// Back where it started: also put back the whitespace it sat between.
		if (index === originalIndex) restoreOrder();
	};

	const changes = (): Change[] => {
		const list = [...styles.values()];
		const text = textNode?.data ?? originalText;
		if (text !== originalText) list.push({ property: 'text', from: originalText, to: text });
		if (index !== originalIndex) {
			list.push({
				property: 'order',
				from: `${originalIndex + 1}/${siblingCount}`,
				to: `${index + 1}/${siblingCount}`,
			});
		}
		return list;
	};

	const revert = (): void => {
		settle(observer.takeRecords());
		styles.clear();
		paint();
		if (ownsText && textNode) {
			write(() => {
				textNode.data = originalText;
			});
			ownsText = false;
		}
		restoreOrder();
		index = originalIndex;
	};

	return {
		element,
		before,
		text: textNode ? originalText : null,
		canMove: siblingCount > 1,
		setStyle,
		setText,
		move,
		changes,
		revert,
		/** Reverts for good. A trial is not usable afterwards. */
		dispose: (): void => {
			revert();
			observer.disconnect();
		},
	};
};

export type Trial = ReturnType<typeof createTrial>;

/**
 * The changes as the body of a comment.
 *
 * Plain text on purpose: a tweak is a comment, so every agent and watcher that
 * already reads one can act on it without learning a second shape.
 */
export const describeChanges = (changes: Change[]): string =>
	[
		'Ajustes probados en el navegador. Aplicalos en el código con los tokens del proyecto:',
		...changes.map(({ property, from, to }) =>
			property === 'text'
				? `text: ${JSON.stringify(from)} → ${JSON.stringify(to)}`
				: `${property}: ${from || 'sin valor'} → ${to}`,
		),
	].join('\n');
