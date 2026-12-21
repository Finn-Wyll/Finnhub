import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import './styles/index.css';
import App from './App';
import { initInput } from './lib/input';
import { initSpatialNavigation } from './lib/spatial';

// TV / remote support: modality tracking (data-tv, data-input on <html>) and D-pad navigation.
initInput();
initSpatialNavigation();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
