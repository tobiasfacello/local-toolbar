import { captureElement } from '../comments/transport.js';
import type { CommentRect } from '../comments/types.js';

/**
 * Screenshots an arbitrary dragged region rather than one element.
 *
 * The `CAPTURE` message `captureElement` sends already takes any document-space
 * rect — see `apps/extension/src/service-worker.js`'s `capture`, which crops
 * whatever it is handed and has no notion of "element" at all. Calling straight
 * through means a dragged region gets the exact same compositor-faithful crop
 * an element does, for the exact same reason: `chrome.tabs.captureVisibleTab`
 * paints what the page actually looks like, gradients and `backdrop-filter`
 * and web fonts included, where a DOM-to-canvas library would get all three
 * wrong. On the npm path this answers null, same as element capture, and that
 * is the correct answer — not a fallback waiting to be written.
 */
export const captureRegion = (rect: CommentRect): Promise<string | null> => captureElement(rect);
