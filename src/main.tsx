import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/anek-latin';
import '@fontsource-variable/anek-devanagari';
import './ui/styles.css';
import { App } from './ui/App';
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
