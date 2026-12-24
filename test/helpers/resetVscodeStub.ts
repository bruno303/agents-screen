import { beforeEach } from 'vitest';
import type { VscodeStubGlobal } from './vscodeState';

// The stub keeps mutable state on globalThis; reset it before each test when
// that state exists without loading the stub into test files that never use it.
beforeEach(() => {
  const state = (globalThis as typeof globalThis & VscodeStubGlobal).__vscodeStub;
  if (state) state.reset();
});
