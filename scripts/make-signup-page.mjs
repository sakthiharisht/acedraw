// Builds the sign-up page for phones (src/signup) into one HTML file with
// everything inside it, ready to put on the club's website. Members answer the
// sign-up questions on it before they come and get a code to type at the
// check-in screen. It sends nothing anywhere, so it can live on any web host.
//
//   npm run signup-page -- --club "Club name" [--logo <file>] [--out <folder>]
//
// The logo goes inside the file; it is never committed (the club's own).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? undefined : args[i + 1];
};
const club = option('club');
const logo = option('logo');
if (!club) {
  console.error('Usage: npm run signup-page -- --club "Club name" [--logo <file>] [--out <folder>]');
  process.exit(1);
}
const root = fileURLToPath(new URL('..', import.meta.url));
const out = resolve(option('out') ?? join(root, 'release', 'signup'));

const built = await build({
  configFile: false,
  root,
  logLevel: 'warn',
  build: {
    write: false,
    minify: true,
    target: 'es2020',
    lib: { entry: join(root, 'src', 'signup', 'page.ts'), formats: ['iife'], name: 'signUpPage' },
  },
});
const chunk = [built]
  .flat()
  .flatMap((b) => b.output)
  .find((file) => file.type === 'chunk');
if (!chunk) {
  console.error("The page's script didn't build.");
  process.exit(1);
}

const html = (text) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const types = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp' };
let header = `<span class="club">${html(club)}</span>`;
if (logo) {
  const type = types[extname(logo).toLowerCase()];
  if (!type) {
    console.error('The logo needs to be a PNG, JPEG, SVG or WebP file.');
    process.exit(1);
  }
  header = `<img src="data:${type};base64,${readFileSync(logo).toString('base64')}" alt="${html(club)}">`;
}

const page = readFileSync(join(root, 'src', 'signup', 'page.html'), 'utf8')
  .replace('%HEADER%', () => header)
  .replaceAll('%CLUB%', () => html(club))
  .replace('/*STYLE*/', () => readFileSync(join(root, 'src', 'signup', 'page.css'), 'utf8'))
  // A script can't hold "</script" inside it.
  .replace('/*SCRIPT*/', () => chunk.code.replace(/<\/script/gi, '<\/script'));

mkdirSync(out, { recursive: true });
const file = join(out, 'index.html');
writeFileSync(file, page);
console.log(`Sign-up page: ${file} (${Math.round(page.length / 1024)} KB). Put it on the club's website, and share its address.`);
