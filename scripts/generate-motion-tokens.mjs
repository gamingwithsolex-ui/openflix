import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMotionTokensCss } from '../shared/motionTokens.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, '..', 'src', 'styles', 'motion-tokens.css');

const css = buildMotionTokensCss();
const checkOnly = process.argv.includes('--check');

if (checkOnly) {
  const existing = fs.existsSync(OUT_PATH) ? fs.readFileSync(OUT_PATH, 'utf8') : '';
  if (existing !== css) {
    console.error('motion-tokens.css is out of sync with shared/motionTokens.mjs. Run: node scripts/generate-motion-tokens.mjs');
    process.exit(1);
  }
  console.log('motion-tokens.css matches shared/motionTokens.mjs.');
} else {
  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, css, 'utf8');
  console.log(`Generated ${OUT_PATH} (${Buffer.byteLength(css, 'utf8')} bytes)`);
}
