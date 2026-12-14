import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// When hosted on static domains (e.g., custom domains like alisim.sbs, GitHub Pages,
// Cloudflare Pages, Netlify, Vercel), transparently route all relative /api/* requests
// to our live Supabase Edge Function gateway so both local/Node server and static
// production hosts work identically with zero exposed secrets.
const SUPABASE_EDGE_API_BASE = 'https://kfraikkxjixyybvlzuce.supabase.co/functions/v1/api';

if (typeof window !== 'undefined') {
  const host = window.location.hostname.toLowerCase();
  const isExpressBackendHost =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.run.app');
  const isStaticPagesHost = !isExpressBackendHost;

  const originalFetch = window.fetch.bind(window);
  let edgeSupportsCredentials = true;

  const wrappedFetch: typeof window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof input === 'string' && input.startsWith('/api/')) {
      if (isStaticPagesHost) {
        const edgeUrl = `${SUPABASE_EDGE_API_BASE}${input.slice(4)}`;
        if (edgeSupportsCredentials) {
          const mergedHeaders = new Headers(init?.headers || undefined);
          if (!mergedHeaders.has('X-Requested-With')) {
            mergedHeaders.set('X-Requested-With', 'alisim');
          }
          if (
            input.startsWith('/api/payments/direct-verify') ||
            input.startsWith('/api/admin/payments/test-connections')
          ) {
            mergedHeaders.set('x-region', 'eu-central-1');
          }
          return originalFetch(edgeUrl, {
            ...init,
            credentials: 'include',
            headers: mergedHeaders,
          }).catch((err) => {
            // If an older Edge Function deployment responds with wildcard CORS (*),
            // gracefully fall back to credential-free requests so the UI keeps working.
            if (err instanceof TypeError) {
              edgeSupportsCredentials = false;
              const fallbackHeaders = new Headers(init?.headers || undefined);
              fallbackHeaders.delete('X-Requested-With');
              return originalFetch(edgeUrl, {
                ...init,
                credentials: 'omit',
                headers: fallbackHeaders,
              });
            }
            throw err;
          });
        }
        return originalFetch(edgeUrl, { ...init, credentials: 'omit' });
      }
      const mergedHeaders = new Headers(init?.headers || undefined);
      if (!mergedHeaders.has('X-Requested-With')) {
        mergedHeaders.set('X-Requested-With', 'alisim');
      }
      return originalFetch(input, {
        ...init,
        credentials: init?.credentials || 'include',
        headers: mergedHeaders,
      });
    }
    return originalFetch(input, init);
  };

  try {
    Object.defineProperty(window, 'fetch', {
      value: wrappedFetch,
      configurable: true,
      writable: true,
    });
  } catch {
    // Ignore if host environment marks window.fetch as non-configurable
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

