import { formatMeasurement, type LocationParts, type Measurement } from '../engine/format.js';
import { previewElement } from '../engine/preview.js';
import { readBoxModel } from '../measure/box-model.js';
import { sampleColor } from '../measure/color.js';
import { relate } from '../measure/distance.js';
import { readTokens } from '../measure/tokens.js';
import type { Gap, Relation } from '../measure/types.js';
import { readTypography } from '../measure/typography.js';

/**
 * One thing the agent asked the browser to do, as the daemon queued it.
 *
 * `params` stays a loose bag rather than a per-`kind` discriminated union: the
 * daemon that queues these (`apps/bridge/src/requests.js`) is plain JS with no
 * notion of a `selector` or a `to`, and it only ever forwards this object
 * whole — narrowing `params` here would buy nothing but a cast at the one call
 * site that already knows which `kind` it built.
 */
export interface AgentRequest {
	id: string;
	kind: 'audit' | 'inspect' | 'measure';
	params: Record<string, unknown>;
}

/**
 * What `executeRequest` needs from the overlay it runs inside, injected rather
 * than imported.
 *
 * Both close over state that only exists once `bootstrap.ts` has finished
 * wiring the overlay — `runAudit` over the findings store, `resolveLocation`
 * over the fiber-walking resolver — well after this module can be imported and
 * exercised against a bare DOM fixture on its own. `resolveLocation` is also
 * the one a caller can simply omit: a location that never resolves degrades to
 * the same "no React source available" a hover pick already shows, rather than
 * an error a correctly wired caller would never actually trigger.
 */
export interface RequestHandlers {
	/**
	 * Runs the standing audit and reports findings already shaped for the wire.
	 * Never a live `Element` or `ResolvedContext` — neither survives `JSON.stringify`
	 * on the way to the daemon, so shaping that is this handler's job, not
	 * `executeRequest`'s: it only relays whatever comes back.
	 */
	runAudit: () => Promise<unknown[]>;
	resolveLocation?: (element: Element) => Promise<LocationParts>;
}

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const found = <T>(value: T): Result<T> => ({ ok: true, value });
const missing = (error: string): Result<never> => ({ ok: false, error });

/**
 * Resolves a request's selector against the live page.
 *
 * `querySelector` throws on a syntactically invalid selector — an agent's best
 * guess at one, not a value this module controls — so that has to become the
 * same kind of answer as finding nothing, not a rejection the caller has to
 * unwrap.
 */
const findElement = (selector: unknown): Result<Element> => {
	if (typeof selector !== 'string' || selector.trim() === '') return missing('Falta el selector.');
	let element: Element | null;
	try {
		element = document.querySelector(selector);
	} catch {
		return missing(`Selector inválido: ${selector}`);
	}
	return element ? found(element) : missing(`Ningún elemento coincide con ${selector}`);
};

/** What a hover pick already falls back to when React never rendered the element. */
const degradedLocation = (element: Element): LocationParts => ({
	preview: previewElement(element),
	componentName: null,
	source: null,
	listItemKey: null,
});

/**
 * One read of every instrument for a single element — the same shape the
 * local inspect panel already reads through, plus the location a panel does
 * not need: a human looking at the highlighted element has no use for a
 * `file:line`, and a remote agent has nothing else to go on.
 */
const readMeasurement = async (
	element: Element,
	resolveLocation: RequestHandlers['resolveLocation'],
): Promise<Measurement> => ({
	location: resolveLocation ? await resolveLocation(element) : degradedLocation(element),
	box: readBoxModel(element),
	typography: readTypography(element, readTokens(document)),
	color: sampleColor(element),
	relation: null,
});

/**
 * Picks the one gap `Measurement.relation` has room for.
 *
 * Two elements are normally adjacent along one axis and overlapping or aligned
 * on the other, so `relate` reports exactly one gap and there is nothing to
 * choose between. The rare exception — a pair sharing neither a row nor a
 * column — reports both, and the smaller is the tighter, more likely intended
 * relationship. Carrying both would need a change to `Measurement.relation`,
 * which this task does not touch.
 */
const primaryGap = (relation: Relation): Gap | null => {
	if (relation.horizontal && relation.vertical) {
		return relation.horizontal.value <= relation.vertical.value
			? relation.horizontal
			: relation.vertical;
	}
	return relation.horizontal ?? relation.vertical;
};

/**
 * Turns one queued request into the answer the agent's `await` is blocked on.
 *
 * Always resolves. A selector matching nothing, an unknown `kind`, a handler
 * that rejected — every one of these is data the agent reads and acts on, never
 * a rejection that leaves the daemon's queue holding a request nobody will ever
 * settle. The `try`/`catch` around the switch is the backstop for the one thing
 * this module cannot itself guarantee: that `runAudit` and `resolveLocation`,
 * both supplied by the caller, keep that same promise.
 */
export const executeRequest = async (
	request: AgentRequest,
	handlers: RequestHandlers,
): Promise<unknown> => {
	try {
		switch (request.kind) {
			case 'audit':
				return { findings: await handlers.runAudit() };

			case 'inspect': {
				const target = findElement(request.params.selector);
				if (!target.ok) return { error: target.error };
				const measurement = await readMeasurement(target.value, handlers.resolveLocation);
				return { measurement: formatMeasurement(measurement) };
			}

			case 'measure': {
				const from = findElement(request.params.selector);
				if (!from.ok) return { error: from.error };
				const to = findElement(request.params.to);
				if (!to.ok) return { error: to.error };
				const measurement = await readMeasurement(from.value, handlers.resolveLocation);
				const gap = primaryGap(relate(measurement.box.border, readBoxModel(to.value).border));
				measurement.relation = gap ? { gap, to: previewElement(to.value) } : null;
				return { measurement: formatMeasurement(measurement) };
			}

			default:
				return { error: `Tipo de solicitud desconocido: ${request.kind}` };
		}
	} catch (error) {
		return { error: error instanceof Error ? error.message : String(error) };
	}
};
