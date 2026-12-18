#!/usr/bin/env node
/**
 * Bundles port/src/main.ts + unmodified upstream/game/src/core/* + opencc-js
 * into port/assets/rich4_bundle.js for QuickJS-ng on Desktop & PS Vita.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const requireFromUpstream = createRequire(path.join(rootDir, 'upstream', 'game', 'package.json'));
const esbuild = requireFromUpstream('esbuild');

const entry = path.join(rootDir, 'port', 'src', 'main.ts');
const outfile = path.join(rootDir, 'port', 'assets', 'rich4_bundle.js');

const result = await esbuild.build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  minify: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2022'],
  nodePaths: [path.join(rootDir, 'upstream', 'game', 'node_modules')],
  charset: 'utf8',
  logLevel: 'info',
  define: {
    'import.meta.env.DEV': 'false',
    'import.meta.env.BASE_URL': '"./"',
  },
});

if (result.errors.length > 0) {
  process.exit(1);
}
