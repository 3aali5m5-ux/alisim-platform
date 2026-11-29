import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// When hosted on static domains (e.g., GitHub Pages *.github.io), transparently route
// all relative /api/* requests to our live Supabase Edge Function gateway so both
// local/Node server and GitHub Pages work identically with zero exposed secrets.
const SUPABASE_EDGE_API_BASE = 'https://kfraikkxjixyybvlzuce.supabase.co/functions/v1/api';

if (typeof window !== 'undefined') {
  const host = window.location.hostname;
  const isStaticPagesHost =
    host.endsWith('.github.io') ||
    host.endsWith('.pages.dev') ||
    host.endsWith('.netlify.app') ||
    host.endsWith('.vercel.app');

  if (isStaticPagesHost) {
    const originalFetch = window.fetch.bind(window);
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      if (typeof input === 'string' && input.startsWith('/api/')) {
        const edgePath = input.slice(4); // '/api/bootstrap' -> '/bootstrap'
        return originalFetch(`${SUPABASE_EDGE_API_BASE}${edgePath}`, init);
      }
      return originalFetch(input, init);
    };
  }
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js', { scope: './' })
      .then((reg) => {
        reg.update().catch(() => {});
      })
      .catch(() => {
        // Ignore service worker registration errors in sandboxed iframes
      });
  });
}

createRoot(document.getElementById('root')!).render(<App />);

