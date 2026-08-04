/**
 * What a drop and a paste have in common.
 *
 * Both hand over a `DataTransfer`, so the two gestures share one path into the
 * attachment pipeline instead of growing two that drift apart.
 */

/** True when the drag carries files, rather than a selection from the host page. */
export const hasFiles = (transfer: DataTransfer | null): boolean =>
	Array.from(transfer?.types ?? []).includes('Files');

export const imagesFrom = (transfer: DataTransfer | null): File[] =>
	Array.from(transfer?.files ?? []).filter((file) => file.type.startsWith('image/'));
