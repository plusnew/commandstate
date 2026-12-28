import { batch } from "@preact/signals-core";

let updates: (() => void)[] = [];

export function schedule(update: () => void): void {
  updates.push(update);
  if (updates.length === 1) {
    queueMicrotask(() => {
      const pending = updates;
      // Updates scheduled while effects run belong to the next batch.
      updates = [];
      batch(() => {
        for (const update of pending) {
          update();
        }
      });
    });
  }
}
