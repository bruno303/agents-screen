import { describe, expect, it } from 'vitest';
import { GlobalStateProjectStore, type Memento } from '../../src/infrastructure/vscode/globalStateProjectStore';
import { PROJECTS_STATE_KEY } from '../../src/infrastructure/vscode/settingKeys';

function fakeMemento(initial?: unknown): Memento & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  if (initial !== undefined) data.set(PROJECTS_STATE_KEY, initial);
  return {
    data,
    get: (key: string) => data.get(key),
    update: (key, value) => {
      data.set(key, value);
      return Promise.resolve();
    },
  };
}

describe('GlobalStateProjectStore', () => {
  it('starts empty', async () => {
    expect(await new GlobalStateProjectStore(fakeMemento()).list()).toEqual([]);
  });

  it('adds idempotently and keeps order', async () => {
    const store = new GlobalStateProjectStore(fakeMemento());
    await store.add('/a');
    await store.add('/b');
    await store.add('/a');
    expect(await store.list()).toEqual(['/a', '/b']);
  });

  it('removes idempotently', async () => {
    const store = new GlobalStateProjectStore(fakeMemento(['/a', '/b']));
    await store.remove('/a');
    await store.remove('/a');
    await store.remove('/missing');
    expect(await store.list()).toEqual(['/b']);
  });

  it('ignores a corrupt value', async () => {
    expect(await new GlobalStateProjectStore(fakeMemento('oops')).list()).toEqual([]);
    expect(await new GlobalStateProjectStore(fakeMemento({ a: 1 })).list()).toEqual([]);
  });

  it('drops non-string items and duplicates', async () => {
    const store = new GlobalStateProjectStore(fakeMemento(['/a', 1, null, '/a', '/b']));
    expect(await store.list()).toEqual(['/a', '/b']);
  });

  it('stores under the versioned key', async () => {
    const m = fakeMemento();
    await new GlobalStateProjectStore(m).add('/a');
    expect(m.data.get('worktreeAgents.projects.v1')).toEqual(['/a']);
  });
});
