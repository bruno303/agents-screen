import { tests } from './smoke';

// A tiny sequential runner instead of mocha: the tests share one window and
// each builds on the state the previous one left.
export async function run(): Promise<void> {
  for (const { name, fn } of tests) {
    try {
      await fn();
      console.log(`ok - ${name}`);
    } catch (error) {
      const message = error instanceof Error ? error.stack ?? error.message : String(error);
      throw new Error(`E2E test failed: ${name}\n${message}`, { cause: error });
    }
  }
}
