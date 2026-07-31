export interface SourceLocation {
	fileName: string;
	lineNumber?: number;
	columnNumber?: number;
}

export interface ComponentFrame {
	name: string;
	source: SourceLocation | null;
}

export interface ResolvedContext {
	/**
	 * The element this context describes. Kept on the context so a
	 * multi-selection can be redrawn on scroll without re-running hit-testing.
	 */
	element: Element;
	/** Abbreviated opening tag, e.g. `<a class="..." href="#">Text</a>`. */
	preview: string;
	componentName: string | null;
	source: SourceLocation | null;
	/** Owner chain above the element, nearest first. */
	stack: ComponentFrame[];
	/** React `key`, when the element is a sibling inside a list. */
	listItemKey: string | null;
	/** True when no React source could be resolved — surfaced, never hidden. */
	degraded: boolean;
}
