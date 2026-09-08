import type { ReactNode } from 'react';

const ITEMS = [
	{ id: 'a', label: 'First item' },
	{ id: 'b', label: 'Second item' },
	{ id: 'c', label: 'Third item' },
];

// Case 1: siblings that share one JSX source location. Only `key` tells them
// apart, so the engine has to surface it.
function ListItem({ label }: { label: string }) {
	return <li className="item">{label}</li>;
}

// Case 2: a wrapper that only renders children. It must NOT appear in the owner
// stack — that is the whole reason for using getOwnerStack over getParentStack.
function Panel({ children }: { children: ReactNode }) {
	return <section className="panel">{children}</section>;
}

// Case 3: nested components with a deeper owner chain.
function LoginForm() {
	return (
		<Panel>
			<form>
				<input name="email" placeholder="Email" />
				<a className="ml-auto inline-block text-sm" href="#">
					Forgot your password?
				</a>
			</form>
		</Panel>
	);
}

// Case 4: accessibility problems on purpose, each in its own component so the
// audit has a distinct file and line to resolve to. The point of the fixture is
// not that axe finds them — axe is what it is — but that every finding maps back
// to the exact line written here.
function MissingAlt() {
	return <img className="hero" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" />;
}

function UnlabelledButton() {
	return <button type="button" className="icon-only" />;
}

function LowContrast() {
	return (
		<p style={{ color: '#8a8a8a', background: '#ffffff' }}>
			Contrast below the WCAG AA threshold
		</p>
	);
}

// Fixtures for the layout and typography auditors (Task 10): the first time
// either meets a real browser, which computes real geometry — jsdom never
// does. Every element in this section zeroes its own margin explicitly so
// the only off-scale or near-miss findings that fire are the ones each case
// names, not incidental UA-stylesheet defaults picking up the tokens below.
//
// A --space-2 was dropped from an earlier draft (Task 10) because tokenFor
// matched by value alone back then: --space-2: 16px collided with this
// unstyled page's ambient 16px body text and turned every ordinary paragraph
// into an "off-scale-size" finding — measured, not guessed, by adding and
// removing it and diffing the audit's count.
//
// Task 23 fixed tokenFor to check what property a token is actually used
// with, so --space-2 is back at 18px, referenced only through the
// .guard-box-2 rule below — a real stylesheet declaration, not an inline
// `style` prop, because tokenFor's evidence comes from parsing stylesheet
// rules, not from reading elements' inline styles. GuardFixture (case 5) is
// the one case that needs it; see its own comment for why.
const AUDIT_TOKENS_CSS = `
	:root {
		--text-lg: 18px;
		--space-2: 18px;
		--space-3: 24px;
	}
	.guard-box-2 {
		margin-right: var(--space-2);
	}
`;

// The negative control the branch went without: every other fixture here, and
// every token above, is declared in **px**, which is why a defect that made
// `tokenFor` match nothing at all on a rem-declared scale survived a full
// branch of review, two browser verifications and 753 tests. The auditors index
// what the stylesheet wrote and query what getComputedStyle returned, so a
// scale authored in rem is a different code path from a scale authored in px,
// and only this fixture exercises it.
//
// Everything here is correct on purpose: every padding, every gap and every
// font-size reaches its value through one of these tokens, so the whole
// fixture must produce **zero** findings. If it ever produces one, the unit
// normalisation in measure/tokens.ts has regressed.
//
// The values are picked against the rest of this page, not freely. 1.25rem
// (20px) and 1.5rem (24px) are the two type steps far enough from every size
// the page already renders — 13px (the UA monospace <kbd>), 15, 16, 18 and the
// <h1>'s 32 — that near-miss-size stays quiet; 0.75rem (12px) would sit 1px
// from that 13px <kbd> and fire. None of the spacing values collide with the
// user-agent margins the page's unstyled chrome produces (16px, 21.44px, 40px),
// which would silence a finding elsewhere and make this fixture look like it
// had fixed something.
//
// What it deliberately does *not* cover: Tailwind v4 generates most spacing
// utilities as `calc(var(--spacing) * 4)` rather than declaring a token per
// step, and no token then holds the computed 16px at all. That is a second,
// separate cause of the same false positive, and this fixture is not evidence
// against it.
const REM_SCALE_CSS = `
	:root {
		--rem-space-2: 0.5rem;
		--rem-space-3: 0.75rem;
		--rem-space-6: 1.5rem;
		--rem-text-xl: 1.25rem;
		--rem-text-2xl: 1.5rem;
	}
	.rem-fixture {
		display: flex;
		flex-direction: column;
		gap: var(--rem-space-2);
	}
	.rem-stack {
		display: flex;
		flex-direction: column;
		gap: var(--rem-space-6);
	}
	.rem-card {
		margin: 0;
		padding: var(--rem-space-3);
		background: #e8ecf1;
		border: 1px solid #b9c2cf;
	}
	.rem-card-title {
		margin: 0;
		font-size: var(--rem-text-xl);
	}
	.rem-card-total {
		margin: 0;
		font-size: var(--rem-text-2xl);
	}
	.rem-card-body {
		margin: 0;
	}
`;

// 16px: identical to the page's ambient body text, on purpose. It merges
// into the existing 16px cluster (difference 0, near-miss-size ignores it)
// rather than adding a new distinct size for the global scan to trip on —
// and, per the note above, 16 is safe precisely because no token holds it.
const fixtureLabelStyle = { margin: 0, fontSize: 16, fontWeight: 600 } as const;

// Case 1: a column of four cards with gaps of 24, 22, 24px. The middle gap
// should read as an inconsistent-gap against the 24px the other two agree on.
function GapFixture() {
	const cards = ['Tarjeta A', 'Tarjeta B', 'Tarjeta C', 'Tarjeta D'];
	const gapAfter = [24, 22, 24];
	return (
		<div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
			<h3 style={fixtureLabelStyle}>
				1. Separación de 24 / 22 / 24px — debería marcar un inconsistent-gap
			</h3>
			<div style={{ display: 'flex', flexDirection: 'column', width: 240 }}>
				{cards.map((label, index) => (
					<div
						key={label}
						style={{
							height: 56,
							marginBottom: gapAfter[index] ?? 0,
							background: '#e8ecf1',
							border: '1px solid #b9c2cf',
						}}
					>
						{label}
					</div>
				))}
			</div>
		</div>
	);
}

// Case 2: two buttons whose left edges differ by 3px, well inside the
// near-miss band (0.5–4px) — a difference nobody typed on purpose.
function AlignmentFixture() {
	return (
		<div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
			<h3 style={fixtureLabelStyle}>
				2. Bordes izquierdos a 3px — debería marcar un near-miss-alignment
			</h3>
			<div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
				<button type="button" style={{ width: 160, height: 40, padding: 0, fontSize: 16 }}>
					Botón A
				</button>
				<button
					type="button"
					style={{
						width: 160,
						height: 40,
						padding: 0,
						fontSize: 16,
						position: 'relative',
						left: 3,
					}}
				>
					Botón B (+3px)
				</button>
			</div>
		</div>
	);
}

// Case 3: font-size written by hand as 18px while --text-lg declares exactly
// that value on :root — the token exists and this element ignored it.
function OffScaleSizeFixture() {
	return (
		<div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
			<h3 style={fixtureLabelStyle}>
				3. font-size: 18px junto a --text-lg: 18px — debería marcar un off-scale-size
			</h3>
			<h2 style={{ margin: 0, fontSize: 18 }}>Encabezado con tamaño escrito a mano</h2>
		</div>
	);
}

// Case 4: 15px next to 16px, a pixel apart — indistinguishable at a glance,
// which is exactly what near-miss-size exists to catch.
function NearMissSizeFixture() {
	return (
		<div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
			<h3 style={fixtureLabelStyle}>
				4. 15px junto a 16px — debería marcar un near-miss-size
			</h3>
			<div style={{ display: 'flex', gap: 16 }}>
				<p style={{ margin: 0, fontSize: 15 }}>Párrafo a 15px</p>
				<p style={{ margin: 0, fontSize: 16 }}>Párrafo a 16px</p>
			</div>
		</div>
	);
}

// Case 5: the false-positive guard. Four boxes, not three: inconsistentGaps
// only flags a gap once its neighbours agree on a different one (frequency
// >= 2), so three boxes — two gaps, neither repeated — would stay silent on
// its own and prove nothing about the guard. Four boxes give three real
// edge-to-edge gaps of 24, 18, 24px; the container is sized to exactly fit
// content + margins, so justify-content has no free space left to
// redistribute and the gaps are the margins, precisely.
//
// box2's 18px margin is var(--space-2) (the .guard-box-2 rule above) — a
// real, correctly-typed token match, so offScaleValues stays silent on it
// for the honest reason, not by accident. Before Task 23 this fixture's
// silence secretly depended on tokenFor matching --text-lg — a *type*
// token — by value alone, the exact collision Task 23 closed; the fixture
// would have started emitting an off-scale-margin finding the moment that
// landed, if left as it was. Now the guard fixture's silence rests on
// exactly one thing: without justify-content: space-between marking the
// spread deliberate, this is precisely the shape inconsistentGaps exists to
// catch — two 24s and an 18, six inside MAX_GAP_DIFFERENCE — and the SPREAD
// exemption in layout.ts is the only reason it stays completely silent.
function GuardFixture() {
	const boxStyle = { width: 40, height: 40, background: '#e8ecf1', border: '1px solid #b9c2cf' } as const;
	return (
		<div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
			<h3 style={fixtureLabelStyle}>
				5. space-between con separaciones desiguales — no debería marcar nada (guarda)
			</h3>
			<div style={{ display: 'flex', justifyContent: 'space-between', width: 234 }}>
				<div style={{ ...boxStyle, marginRight: 24 }} />
				<div className="guard-box-2" style={boxStyle} />
				<div style={{ ...boxStyle, marginRight: 24 }} />
				<div style={boxStyle} />
			</div>
		</div>
	);
}

// Case 6: the rem scale — see REM_SCALE_CSS above. Class-driven rather than
// inline like its five siblings, and for a reason the auditors care about:
// tokenFor's evidence for what a token is *for* comes from parsing stylesheet
// rules, so a `padding: var(--rem-space-3)` written in a `style` prop would
// leave every token here unconstrained, and an unconstrained spacing token
// answers a font-size question — which is how a 16px paragraph anywhere on the
// page would turn into "debería ser var(--rem-space-4)".
function RemScaleFixture() {
	const cards = [
		{ title: 'Tarjeta en rem', body: 'padding: var(--rem-space-3) — 0.75rem, o 12px computados.' },
		{ title: 'Segunda tarjeta', body: 'La separación entre tarjetas es var(--rem-space-6).' },
		{ title: 'Tercera tarjeta', body: 'Tres tarjetas: dos separaciones iguales, ninguna sospechosa.' },
	];
	return (
		<div className="rem-fixture">
			<h3 style={fixtureLabelStyle}>
				6. Escala declarada en rem, usada correctamente — no debería marcar nada (control negativo)
			</h3>
			<div className="rem-stack">
				{cards.map((card) => (
					<article className="rem-card" key={card.title}>
						<h4 className="rem-card-title">{card.title}</h4>
						<p className="rem-card-body">{card.body}</p>
					</article>
				))}
			</div>
			<p className="rem-card-total">1.5rem = 24px</p>
		</div>
	);
}

function AuditFixtures() {
	return (
		<section style={{ display: 'flex', flexDirection: 'column', gap: 32, marginTop: 24 }}>
			<div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
				{/* fontSize pinned to the ambient 16px: the default h2 size (1.5em,
				24px) exactly equals --space-3 and would itself pick up an
				unintended off-scale-size finding. */}
				<h2 style={{ margin: 0, fontSize: 16 }}>Fixtures para los auditores de layout y tipografía</h2>
				<p style={{ margin: 0 }}>
					Activá el overlay (<kbd>Alt</kbd>+<kbd>A</kbd>) y corré la auditoría (<kbd>A</kbd>). Cada
					caso indica qué hallazgo debería producir.
				</p>
			</div>
			<GapFixture />
			<AlignmentFixture />
			<OffScaleSizeFixture />
			<NearMissSizeFixture />
			<GuardFixture />
			<RemScaleFixture />
		</section>
	);
}

export default function App() {
	return (
		<>
			<style>{AUDIT_TOKENS_CSS}</style>
			<style>{REM_SCALE_CSS}</style>
			<main>
				<h1>local-toolbar playground</h1>
				<p>
					Press <kbd>Alt</kbd>+<kbd>A</kbd> to activate, hover an element, then{' '}
					<kbd>⌘C</kbd>. Press <kbd>A</kbd> to run the accessibility audit, then{' '}
					<kbd>⌘</kbd>+<kbd>⇧</kbd>+<kbd>C</kbd> to copy its findings.
				</p>
				<LoginForm />
				<ul>
					{ITEMS.map((item) => (
						<ListItem key={item.id} label={item.label} />
					))}
				</ul>
				<MissingAlt />
				<UnlabelledButton />
				<LowContrast />
				<AuditFixtures />
			</main>
		</>
	);
}
