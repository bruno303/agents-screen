import esbuild from 'esbuild';

const watch = process.argv.includes('--watch');
const production = process.argv.includes('--production');
const e2e = process.argv.includes('--e2e');

/** @type {import('esbuild').BuildOptions} */
const options = {
  entryPoints: ['src/entrypoints/extension.ts'],
  outfile: 'dist/extension.js',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['vscode'],
  sourcemap: !production,
  minify: production,
  logLevel: 'info',
};

// The E2E launcher runs in plain Node and the suite inside the extension host,
// so each is its own bundle; only the launcher may resolve test-electron.
const e2eBase = { bundle: true, platform: 'node', format: 'cjs', target: 'node20', sourcemap: true, logLevel: 'info' };

if (e2e) {
  await esbuild.build({ ...e2eBase, entryPoints: ['test/e2e/runTests.ts'], outfile: 'dist-e2e/runTests.js', external: ['@vscode/test-electron'] });
  await esbuild.build({ ...e2eBase, entryPoints: ['test/e2e/suite/index.ts'], outfile: 'dist-e2e/suite/index.js', external: ['vscode'] });
  await esbuild.build({ ...e2eBase, entryPoints: ['test/e2e/suite/noWorkspace.ts'], outfile: 'dist-e2e/suite/noWorkspace.js', external: ['vscode'] });
} else if (watch) {
  const context = await esbuild.context(options);
  await context.watch();
  console.log('[esbuild] watching src/entrypoints/extension.ts');
} else {
  await esbuild.build(options);
}
