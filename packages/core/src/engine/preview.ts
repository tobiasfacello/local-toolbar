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
		// Ours, not the source's: an agent grepping for this markup must find it.
		.filter((attribute) => !attribute.name.startsWith('data-local-toolbar'))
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
