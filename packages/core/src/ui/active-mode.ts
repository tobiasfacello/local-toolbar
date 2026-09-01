import type { CommentMode } from '../comments/session.js';
import type { IconName } from './icons.js';
import type { Panel } from './panels-view.js';

/** What the pill's primary button is showing, and therefore what clicking it turns off. */
export type ActiveMode =
	| 'commenting'
	| 'freeze'
	| 'selecting'
	| 'measuring'
	| 'inspecting'
	| 'open-graph'
	| 'idle';

export interface ModeSnapshot {
	commentMode: CommentMode;
	panel: Panel;
	frozen: boolean;
	selectionCount: number;
	inspectorActive: boolean;
	measuring: boolean;
}

/**
 * The one mode the primary button shows when several are on at once.
 *
 * Ordered by how much each one takes over the page, because the button's job is
 * to offer a way out of whatever is interfering most. Commenting owns the
 * clicks; freeze stops the page's events entirely; a selection holds picks that
 * would be lost; measuring paints its own bands and gap labels over the page —
 * more of a takeover than the plain highlight the inspector already draws, but
 * nothing is lost by turning it off, so it ranks under a held selection; the
 * inspector on its own is merely on; a panel is just something Escape already
 * closes.
 */
export const activeMode = (snapshot: ModeSnapshot): ActiveMode => {
	if (snapshot.commentMode !== 'off') return 'commenting';
	if (snapshot.frozen) return 'freeze';
	if (snapshot.selectionCount > 0) return 'selecting';
	if (snapshot.measuring) return 'measuring';
	if (snapshot.inspectorActive) return 'inspecting';
	if (snapshot.panel === 'open-graph') return 'open-graph';
	return 'idle';
};

export const MODE_ICON: Record<ActiveMode, IconName> = {
	commenting: 'comment',
	freeze: 'snowflake',
	selecting: 'layers',
	measuring: 'ruler',
	inspecting: 'crosshair',
	'open-graph': 'image',
	// Idle shows what clicking would start, which is the common case.
	idle: 'comment',
};

/** Written as the action the click performs, since that is what a label promises. */
export const MODE_LABEL: Record<ActiveMode, string> = {
	commenting: 'Salir del modo comentario',
	freeze: 'Descongelar la página',
	selecting: 'Limpiar la selección',
	measuring: 'Salir del modo medición',
	inspecting: 'Apagar el inspector',
	'open-graph': 'Cerrar Open Graph',
	idle: 'Comentar',
};
