import type { CommentMode } from '../comments/session.js';
import type { IconName } from './icons.js';
import type { Panel } from './panels-view.js';

/** What the pill's primary button is showing, and therefore what clicking it turns off. */
export type ActiveMode =
	| 'commenting'
	| 'freeze'
	| 'guiding'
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
	guiding: boolean;
}

/**
 * The one mode the primary button shows when several are on at once.
 *
 * Ordered by how much each one takes over the page, because the button's job is
 * to offer a way out of whatever is interfering most. Commenting owns the
 * clicks; freeze stops the page's events entirely; guiding, like commenting,
 * decides what a click on the page does — placing, moving or selecting a
 * guide instead of the ordinary pick — so it ranks with the modes that
 * redefine clicking rather than with the modes that merely hold state, but
 * under freeze and commenting because it changes nothing else about how the
 * page behaves; a selection holds picks that would be lost; measuring paints
 * its own bands and gap labels over the page — more of a takeover than the
 * plain highlight the inspector already draws, but nothing is lost by turning
 * it off, so it ranks under a held selection; the inspector on its own is
 * merely on; a panel is just something Escape already closes.
 */
export const activeMode = (snapshot: ModeSnapshot): ActiveMode => {
	if (snapshot.commentMode !== 'off') return 'commenting';
	if (snapshot.frozen) return 'freeze';
	if (snapshot.guiding) return 'guiding';
	if (snapshot.selectionCount > 0) return 'selecting';
	if (snapshot.measuring) return 'measuring';
	if (snapshot.inspectorActive) return 'inspecting';
	if (snapshot.panel === 'open-graph') return 'open-graph';
	return 'idle';
};

export const MODE_ICON: Record<ActiveMode, IconName> = {
	commenting: 'comment',
	freeze: 'snowflake',
	// Guiding outranks `selecting`, `measuring` and `inspecting`, so turning
	// it off can drop the button into any of the three depending on what else
	// is still true — reusing any of their icons (`layers`, `ruler`,
	// `crosshair`) would make that specific toggle show no change at all.
	// `pencil` is the one glyph none of the three already claims, and reads
	// as "placing a mark", close enough to what a guide is.
	guiding: 'pencil',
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
	guiding: 'Salir del modo guía',
	selecting: 'Limpiar la selección',
	measuring: 'Salir del modo medición',
	inspecting: 'Apagar el inspector',
	'open-graph': 'Cerrar Open Graph',
	idle: 'Comentar',
};
