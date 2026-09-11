const MAX_TEXT_LENGTH = 100;
const MAX_ATTRIBUTES = 8;

const truncate = (value: string, limit: number): string =>
	value.length <= limit ? value : `${value.slice(0, limit)}…`;

/**
 * Serialises an element to a short opening tag.
 *
 * Full outerHTML is unusable in a label and unhelpful to an agent, which needs
 * enough to identify the element rather than its whole subtree.
 */
export const previewElement = (element: Element): string => {
	const tag = element.tagName.toLowerCase();
	const attributes = [...element.attributes]
		.slice(0, MAX_ATTRIBUTES)
		.map((attribute) => `${attribute.name}="${attribute.value}"`)
		.join(' ');
	const head = attributes ? `${tag} ${attributes}` : tag;
	const text = truncate(
		(element.textContent ?? '').trim().replace(/\s+/g, ' '),
		MAX_TEXT_LENGTH,
	);
	return text ? `<${head}>${text}</${tag}>` : `<${head} />`;
};

/**
 * Where an element sits in the tree, as the chain of child indexes from the
 * document root — `1.3.0.2`.
 *
 * `Finding.id` has to hold two things at once: the same problem found again
 * updates in place across re-scans, and two instances of the same problem stay
 * two findings. Content cannot do both. Two sibling icon grids of empty-but-sized
 * `<div class="box">` serialise to the same string, so both collapsed onto one
 * row whose `element` pointed at the last container, and clicking it scrolled to
 * the wrong instance; header and footer nav links with the same label collapsed
 * the same way. Anything random or per-scan breaks the other half instead. A
 * position answers both: unchanged for an unchanged page, different for every
 * sibling.
 *
 * It does change when the element moves, which is the honest limit of a
 * positional key — a finding about a moved element is then reported as a new one.
 * Keying it on the element's *container*, as the layout tool used to, changed the
 * id whenever anything about the container changed, which is the same cost for a
 * finding that is not even about the container.
 */
export const elementPath = (element: Element): string => {
	const steps: number[] = [];
	for (let node: Element | null = element; node?.parentElement; node = node.parentElement) {
		let index = 0;
		for (let previous = node.previousElementSibling; previous; previous = previous.previousElementSibling) {
			index += 1;
		}
		steps.push(index);
	}
	return steps.reverse().join('.');
};
