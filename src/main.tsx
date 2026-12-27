/// <reference types="vite/client" />
import '@app/polyfills.js';
import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/noto-serif-sc';
import { App } from '@app/App.js';
import '@app/styles.css';

if (typeof window !== 'undefined') {
  (window as unknown as { __UNBOUND_DEV_VAULT__?: boolean }).__UNBOUND_DEV_VAULT__ = Boolean(
    import.meta.env.DEV,
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
