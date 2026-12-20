import { copyFile, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

await mkdir('assets', { recursive: true });
const assets = {
    'vanilla-tilt/dist/vanilla-tilt.min.js': 'vanilla-tilt.min.js',
    'vanilla-tilt/LICENSE': 'vanilla-tilt-LICENSE.txt',
    '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2': 'inter.woff2',
    '@fontsource-variable/inter/LICENSE': 'inter-LICENSE.txt',
    'tailwindcss/LICENSE': 'tailwind-LICENSE.txt'
};
for (const [source, target] of Object.entries(assets)) {
    await copyFile('node_modules/' + source, 'assets/' + target);
}
execFileSync(process.execPath, [
    'node_modules/tailwindcss/lib/cli.js', '-c', 'scripts/tailwind.config.cjs',
    '-i', 'scripts/tracker.css', '-o', 'assets/tracker.css', '--minify'
], { stdio: 'inherit' });
