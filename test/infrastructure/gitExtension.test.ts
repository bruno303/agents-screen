import 'vscode';
import { describe, expect, it } from 'vitest';
import { tryGetGitApi, vscodeGitPath } from '../../src/infrastructure/vscode/gitExtension';
import { vscodeStub } from '../helpers/vscodeState';

const GIT_EXTENSION_ID = 'vscode.git';

function installGitExtension(extension: { isActive?: boolean; exports?: unknown }): void {
  vscodeStub().extensions.set(GIT_EXTENSION_ID, extension);
}

describe('gitExtension', () => {
  it('returns undefined when the Git extension is missing', () => {
    expect(tryGetGitApi()).toBeUndefined();
  });

  it('returns undefined when the Git extension is installed but inactive', () => {
    installGitExtension({
      isActive: false,
      exports: { getAPI: () => ({ git: { path: '/usr/bin/git' } }) },
    });
    expect(tryGetGitApi()).toBeUndefined();
  });

  it('returns undefined when getAPI throws', () => {
    installGitExtension({
      isActive: true,
      exports: { getAPI: () => { throw new Error('disabled'); } },
    });
    expect(tryGetGitApi()).toBeUndefined();
  });

  it('returns the API when active and getAPI succeeds', () => {
    const api = { git: { path: '/usr/bin/git' } };
    installGitExtension({ isActive: true, exports: { getAPI: () => api } });

    expect(tryGetGitApi()).toBe(api);
  });

  describe('vscodeGitPath', () => {
    it('returns the configured git path', () => {
      installGitExtension({ isActive: true, exports: { getAPI: () => ({ git: { path: '/opt/git/bin/git' } }) } });

      expect(vscodeGitPath()).toBe('/opt/git/bin/git');
    });

    it('falls back to git when the extension is missing', () => {
      expect(vscodeGitPath()).toBe('git');
    });

    it('falls back to git when the extension is inactive', () => {
      installGitExtension({ isActive: false, exports: { getAPI: () => ({ git: { path: '/usr/bin/git' } }) } });

      expect(vscodeGitPath()).toBe('git');
    });

    it('falls back to git when getAPI throws', () => {
      installGitExtension({ isActive: true, exports: { getAPI: () => { throw new Error('disabled'); } } });

      expect(vscodeGitPath()).toBe('git');
    });

    it('falls back to git when the path is empty', () => {
      installGitExtension({ isActive: true, exports: { getAPI: () => ({ git: { path: '' } }) } });

      expect(vscodeGitPath()).toBe('git');
    });
  });
});
