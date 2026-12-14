// Kopieert de app naar de website: node publish.mjs ../adiso-site
// Komt terecht in <site>/throwtozero/app/ (https://adiso.nl/throwtozero/app/).
import { cpSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const site = process.argv[2];
if (!site || !existsSync(join(site, 'CNAME'))) {
  console.error('Gebruik: node publish.mjs <pad naar adiso-site>');
  process.exit(1);
}

const here = dirname(fileURLToPath(import.meta.url));
const target = resolve(site, 'throwtozero', 'app');
const files = ['index.html', 'manifest.webmanifest', 'sw.js', 'icon.svg', 'icon-mark.svg', 'icons', 'src'];

rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
for (const f of files) cpSync(join(here, f), join(target, f), { recursive: true });
cpSync(join(here, 'icon.svg'), resolve(site, 'assets', 'throwtozero-icon.svg'));

console.log(`Gepubliceerd naar ${target}`);
