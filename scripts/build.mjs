// Build script: esbuild (TypeScript/React bundling) + Tailwind CSS v4 compile API.
// No Vite / PostCSS needed. Usage:
//   node scripts/build.mjs            -> production build into dist/
//   node scripts/build.mjs --serve    -> rebuild on change + local server (http://localhost:5173)
import * as esbuild from 'esbuild';
import { compile } from 'tailwindcss';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './serve.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const require = createRequire(import.meta.url);
const serveMode = process.argv.includes('--serve');

function listFiles(dir, exts) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(p, exts));
    else if (exts.some((e) => entry.name.endsWith(e))) out.push(p);
  }
  return out;
}

async function buildCss() {
  const input = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
  const compiler = await compile(input, {
    base: path.join(root, 'src'),
    async loadStylesheet(id, base) {
      let file;
      if (id === 'tailwindcss') file = require.resolve('tailwindcss/index.css');
      else if (id.startsWith('tailwindcss/')) file = require.resolve(id.endsWith('.css') ? id : `${id}.css`);
      else file = path.resolve(base, id);
      return { path: file, base: path.dirname(file), content: fs.readFileSync(file, 'utf8') };
    },
  });
  // Candidate extraction: every token that could be a class name in the sources.
  const candidates = new Set();
  for (const f of listFiles(path.join(root, 'src'), ['.tsx', '.ts', '.html'])) {
    const text = fs.readFileSync(f, 'utf8');
    for (const tok of text.split(/[\s"'`{}()<>,;=]+/)) if (tok && tok.length < 120) candidates.add(tok);
  }
  const css = compiler.build([...candidates]);
  fs.writeFileSync(path.join(dist, 'styles.css'), css);
}

const common = {
  bundle: true,
  minify: !serveMode,
  sourcemap: serveMode ? 'inline' : false,
  target: ['es2022', 'chrome110', 'firefox110', 'safari16'],
  define: { 'process.env.NODE_ENV': JSON.stringify(serveMode ? 'development' : 'production') },
  logLevel: 'info',
  legalComments: 'none',
};

async function buildAll() {
  fs.mkdirSync(dist, { recursive: true });
  const t0 = Date.now();
  await Promise.all([
    esbuild.build({ ...common, entryPoints: [path.join(root, 'src/main.tsx')], outfile: path.join(dist, 'app.js'), format: 'esm', jsx: 'automatic' }),
    esbuild.build({ ...common, entryPoints: [path.join(root, 'src/workers/analysis.worker.ts')], outfile: path.join(dist, 'worker.js'), format: 'iife' }),
    buildCss(),
  ]);
  fs.copyFileSync(path.join(root, 'index.html'), path.join(dist, 'index.html'));
  const pub = path.join(root, 'public');
  if (fs.existsSync(pub)) for (const f of fs.readdirSync(pub)) fs.copyFileSync(path.join(pub, f), path.join(dist, f));
  console.log(`build finished in ${Date.now() - t0} ms -> ${path.relative(root, dist)}/`);
}

if (fs.existsSync(dist)) fs.rmSync(dist, { recursive: true, force: true });
await buildAll();

if (serveMode) {
  startServer(dist, 5173);
  let timer = null;
  fs.watch(path.join(root, 'src'), { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(() => buildAll().catch((e) => console.error(e)), 150);
  });
}
