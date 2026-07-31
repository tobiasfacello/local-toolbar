// Must come first: bippy installs into __REACT_DEVTOOLS_GLOBAL_HOOK__, which
// React reads once at mount. Importing this after React has no effect at all.
import 'local-toolbar';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.js';

createRoot(document.getElementById('root')!).render(
	<StrictMode>
		<App />
	</StrictMode>,
);
