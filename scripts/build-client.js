'use strict';
// Builds the 3D preview bundle and copies open-licence fonts into public/vendor.
// Run `npm run build:client` after changing client-src/ ; the output is committed so deployment needs no build step.
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..');
const out = path.join(root, 'public', 'vendor');
fs.mkdirSync(path.join(out, 'fonts'), { recursive: true });

const fonts = [
  ['roboto', 'roboto-latin-700-normal.woff'], ['roboto', 'roboto-latin-300-normal.woff'],
  ['roboto-slab', 'roboto-slab-latin-700-normal.woff'], ['pacifico', 'pacifico-latin-400-normal.woff'],
];
for (const [pkg, file] of fonts) {
  fs.copyFileSync(path.join(root, 'node_modules', '@fontsource', pkg, 'files', file), path.join(out, 'fonts', file));
}
// Keep each font's licence text next to the files (Roboto Apache-2.0, Roboto Slab Apache-2.0 / Pacifico OFL-1.1 per package metadata).
let notice = 'Fonts bundled for the 3D preview, from @fontsource packages. Check each package licence before redistribution.\n';
for (const pkg of ['roboto', 'roboto-slab', 'pacifico']) {
  const meta = require(path.join(root, 'node_modules', '@fontsource', pkg, 'package.json'));
  notice += `\n${pkg}: ${meta.license}`;
  const lic = path.join(root, 'node_modules', '@fontsource', pkg, 'LICENSE');
  if (fs.existsSync(lic)) fs.copyFileSync(lic, path.join(out, 'fonts', `LICENSE-${pkg}.txt`));
}
fs.writeFileSync(path.join(out, 'fonts', 'NOTICE.txt'), notice + '\n');

esbuild.buildSync({
  entryPoints: [path.join(root, 'client-src', 'preview3d.js')],
  bundle: true, minify: true, format: 'iife', globalName: 'Preview3D',
  outfile: path.join(out, 'preview3d.js'), target: ['es2020'], legalComments: 'linked',
});
console.log('Built public/vendor/preview3d.js and copied fonts');
