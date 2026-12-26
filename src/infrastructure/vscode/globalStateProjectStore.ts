import type { ProjectStore } from '../../application/ports';
import { PROJECTS_STATE_KEY } from './settingKeys';

export interface Memento {
  get(key: string): unknown;
  update(key: string, value: unknown): Thenable<void>;
}

export class GlobalStateProjectStore implements ProjectStore {
  constructor(private readonly memento: Memento) {}

  list(): Promise<string[]> {
    const raw = this.memento.get(PROJECTS_STATE_KEY);
    if (!Array.isArray(raw)) return Promise.resolve([]);
    return Promise.resolve([...new Set(raw.filter((item): item is string => typeof item === 'string'))]);
  }

  async add(path: string): Promise<void> {
    const current = await this.list();
    if (current.includes(path)) return;
    await this.memento.update(PROJECTS_STATE_KEY, [...current, path]);
  }

  async remove(path: string): Promise<void> {
    const current = await this.list();
    if (!current.includes(path)) return;
    await this.memento.update(PROJECTS_STATE_KEY, current.filter((p) => p !== path));
  }
}
