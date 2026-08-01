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

export default function App() {
	return (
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
		</main>
	);
}
