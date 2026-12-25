import react from '@vitejs/plugin-react';
import type { Connect, Plugin } from 'vite';
import { defineConfig } from 'vite';
import hosts from './src/live/hosts.json' with { type: 'json' };
import pkg from './package.json' with { type: 'json' };

/** Browser preview only: price sites do not allow cross-origin reads, so the dev server fetches for the page. The desktop app never uses this. */
function priceProxy(): Plugin {
  const handler: Connect.NextHandleFunction = (req, res, next) => {
    const m = /^\/proxy\/([^/]+)(\/.*)$/.exec(req.url ?? '');
    if (!m) return next();
    if (req.method !== 'GET' || !hosts.includes(m[1])) { res.statusCode = 403; res.end(); return; }
    fetch(`https://${m[1]}${m[2]}`, { headers: { 'User-Agent': 'Mozilla/5.0' } }).then(async (r) => { res.statusCode = r.status; res.setHeader('content-type', 'text/plain; charset=utf-8'); const ra = r.headers.get('retry-after'); if (ra) res.setHeader('retry-after', ra); res.end(Buffer.from(await r.arrayBuffer())); }, () => { res.statusCode = 502; res.end(); });
  };
  return { name: 'price-proxy', configureServer: (s) => { s.middlewares.use(handler); }, configurePreviewServer: (s) => { s.middlewares.use(handler); } };
}
export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [react(), priceProxy()], clearScreen: false,
  server: { port: 14370, strictPort: true, host: '127.0.0.1', watch: { ignored: ['**/src-tauri/**'] } }, preview: { port: 14371, strictPort: true, host: '127.0.0.1' },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
});
