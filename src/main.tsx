import '@app/polyfills.js';
import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/noto-serif-sc';
import { App } from '@app/App.js';
import '@app/styles.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
