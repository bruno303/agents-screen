import { describe, expect, it } from 'vitest';
import { RemoveProject } from '../../src/application/useCases/removeProject';
import { FakeStore } from '../helpers/fakes';

describe('RemoveProject', () => {
  it('removes the path from the store', async () => {
    const store = new FakeStore(['/a', '/b']);
    await new RemoveProject({ store }).execute('/a');
    expect(store.paths).toEqual(['/b']);
  });
});
