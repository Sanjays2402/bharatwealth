import { build } from 'esbuild';
await build({ entryPoints: ['agent/docs.ts'], outfile: 'dist-agent/docs.mjs', bundle: true, platform: 'node', format: 'esm', external: ['pdfjs-dist', 'read-excel-file'], logLevel: 'warning' });
await import('../dist-agent/docs.mjs');
