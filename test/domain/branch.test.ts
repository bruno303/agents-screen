import { describe, expect, it } from 'vitest';
import { isDefaultBranch, localBranchName } from '../../src/domain/branch';

describe('localBranchName', () => {
  it('strips the remote name up to the first slash', () => {
    expect(localBranchName('origin/main')).toBe('main');
    expect(localBranchName('origin/feat/x')).toBe('feat/x');
  });

  it('returns a ref without a slash unchanged', () => {
    expect(localBranchName('main')).toBe('main');
  });
});

describe('isDefaultBranch', () => {
  it('matches a local default ref', () => {
    expect(isDefaultBranch('main', 'main', [])).toBe(true);
    expect(isDefaultBranch('feat', 'main', [])).toBe(false);
  });

  it('matches the local twin of a remote default ref', () => {
    expect(isDefaultBranch('main', 'origin/main', ['origin/main'])).toBe(true);
    expect(isDefaultBranch('dev', 'origin/main', ['origin/main'])).toBe(false);
  });

  it('keeps slashes of a local default ref intact', () => {
    expect(isDefaultBranch('main', 'release/main', [])).toBe(false);
    expect(isDefaultBranch('release/main', 'release/main', [])).toBe(true);
  });

  it('protects nothing without a default ref', () => {
    expect(isDefaultBranch('main', undefined, [])).toBe(false);
  });
});
