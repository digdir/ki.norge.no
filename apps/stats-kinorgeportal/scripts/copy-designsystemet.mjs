// Copies Designsystemet's styles and script, the ki.norge.no theme and the frontend's fonts into public/, which
// Wrangler then serves with the page. Wrangler runs this before `wrangler dev` and `wrangler deploy` (build.command in
// wrangler.jsonc). Taking the theme and fonts from the repo keeps the page in step with ki.norge.no.
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const app = join(import.meta.dirname, '..');
const repo = join(app, '..', '..');
const web = dirname(require.resolve('@digdir/designsystemet-web'));

const designsystemet = {
	'designsystemet.css': require.resolve('@digdir/designsystemet-css'),
	'theme.css': join(repo, 'design-tokens-build', 'theme.css'),
	// The UMD build has its dependencies bundled in, so the browser can load it without a bundler.
	'designsystemet.js': join(web, '..', 'umd', 'index.js'),
};
copyAll(designsystemet, join(app, 'public', 'designsystemet'));

const frontendFonts = join(repo, 'apps', 'frontend', 'public', 'fonts');
const fonts = { 'fonts.css': join(repo, 'apps', 'frontend', 'src', 'styles', 'fonts.css') };
for (const name of readdirSync(frontendFonts)) if (name.endsWith('.woff2')) fonts[name] = join(frontendFonts, name);
copyAll(fonts, join(app, 'public', 'fonts'));

function copyAll(files, target) {
	mkdirSync(target, { recursive: true });
	for (const [name, source] of Object.entries(files)) copyFileSync(source, join(target, name));
}
