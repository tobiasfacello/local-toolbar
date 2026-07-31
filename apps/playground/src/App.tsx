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

export default function App() {
	return (
		<main>
			<h1>local-toolbar playground</h1>
			<p>
				Press <kbd>Alt</kbd>+<kbd>A</kbd> to activate, hover an element, then{' '}
				<kbd>⌘C</kbd>.
			</p>
			<LoginForm />
			<ul>
				{ITEMS.map((item) => (
					<ListItem key={item.id} label={item.label} />
				))}
			</ul>
		</main>
	);
}
