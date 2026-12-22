import type { CommentMode } from '../comments/session.js';
import type { IconName } from './icons.js';
import type { Panel } from './panels-view.js';

/** What the pill's primary button is showing, and therefore what clicking it turns off. */
export type ActiveMode =
	| 'commenting'
	| 'tweaking'
	| 'freeze'
	| 'selecting'
	| 'inspecting'
	| 'open-graph'
	| 'idle';

export interface ModeSnapshot {
	commentMode: CommentMode;
	/** The comment flow is showing the style controls. */
	tweaking: boolean;
	panel: Panel;
	frozen: boolean;
	selectionCount: number;
	inspectorActive: boolean;
}

/**
 * The one mode the primary button shows when several are on at once.
 *
 * Ordered by how much each one takes over the page, because the button's job is
 * to offer a way out of whatever is interfering most. Commenting owns the
 * clicks; freeze stops the page's events entirely; a selection holds picks that
 * would be lost; the inspector is merely on; a panel is just something Escape
 * already closes.
 */
export const activeMode = (snapshot: ModeSnapshot): ActiveMode => {
	if (snapshot.commentMode !== 'off') return snapshot.tweaking ? 'tweaking' : 'commenting';
	if (snapshot.frozen) return 'freeze';
	if (snapshot.selectionCount > 0) return 'selecting';
	if (snapshot.inspectorActive) return 'inspecting';
	if (snapshot.panel === 'open-graph') return 'open-graph';
	return 'idle';
};

export const MODE_ICON: Record<ActiveMode, IconName> = {
	commenting: 'comment',
	tweaking: 'sliders',
	freeze: 'snowflake',
	selecting: 'layers',
	inspecting: 'crosshair',
	'open-graph': 'image',
	// Idle shows what clicking would start, which is the common case.
	idle: 'comment',
};

/** Written as the action the click performs, since that is what a label promises. */
export const MODE_LABEL: Record<ActiveMode, string> = {
	commenting: 'Salir del modo comentario',
	tweaking: 'Salir del modo ajustes',
	freeze: 'Descongelar la página',
	selecting: 'Limpiar la selección',
	inspecting: 'Apagar el inspector',
	'open-graph': 'Cerrar Open Graph',
	idle: 'Comentar',
};
