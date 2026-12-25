// Bundles the agent service into one file, and with a Rust target name also into one program that needs no Node.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const target = process.argv[2], version = JSON.parse(readFileSync('package.json', 'utf8')).version;
await build({ entryPoints: ['agent/main.ts'], outfile: 'dist-agent/agent.mjs', bundle: true, platform: 'node', target: 'node26', format: 'esm', minify: true, legalComments: 'eof', define: { __VERSION__: JSON.stringify(version) }, loader: { '.wasm': 'empty' }, external: ['@napi-rs/canvas'], logLevel: 'warning',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(process.execPath);" }, plugins: [{ name: 'vite-urls', setup(b) { b.onResolve({ filter: /\?url$/ }, (a) => ({ path: a.path, namespace: 'url' })); b.onLoad({ filter: /.*/, namespace: 'url' }, () => ({ contents: 'export default ""' })); } }] });
if (target) {
  const out = `src-tauri/binaries/bharatwealth-agent-${target}${target.includes('windows') ? '.exe' : ''}`;
  mkdirSync('src-tauri/binaries', { recursive: true });
  writeFileSync('dist-agent/sea.json', JSON.stringify({ main: 'dist-agent/agent.mjs', mainFormat: 'module', output: out, disableExperimentalSEAWarning: true }));
  execFileSync(process.execPath, ['--build-sea', 'dist-agent/sea.json'], { stdio: 'inherit' });
  if (target.includes('darwin')) { chmodSync(out, 0o755); execFileSync('codesign', ['--force', '--sign', '-', out], { stdio: 'inherit' }); }
  console.log(out);
}
