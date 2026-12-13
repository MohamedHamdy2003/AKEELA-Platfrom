import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@akeela/brand/fonts.css';
import '@akeela/brand/tokens.css';
import '@akeela/portal/styles.css';
import '@akeela/brand/sidebar.css';
import '@akeela/brand/activity.css';
import { App } from './app';
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
