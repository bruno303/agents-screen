import { resolve } from 'node:path';
import { runTests } from '@vscode/test-electron';
import { createE2eFixture } from './fixture';

async function main(): Promise<void> {
  const fixture = createE2eFixture();
  try {
    await runTests({
      version: process.env.VSCODE_VERSION ?? 'stable',
      extensionDevelopmentPath: resolve(__dirname, '..'),
      extensionTestsPath: resolve(__dirname, 'suite', 'index.js'),
      // The extension disables itself in Restricted Mode.
      launchArgs: [fixture.main, '--disable-workspace-trust'],
      extensionTestsEnv: {
        WA_E2E_FAKEBIN: fixture.fakebin,
        WA_E2E_HOLD: fixture.hold,
        WA_E2E_FIXTURE: fixture.root,
        XDG_CONFIG_HOME: fixture.configHome,
      },
    });
  } finally {
    fixture.dispose();
  }
}

main().catch((error: unknown) => {
  console.error('E2E run failed:', error);
  process.exit(1);
});
