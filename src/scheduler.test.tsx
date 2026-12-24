import { expect } from "@esm-bundle/chai";
import { effect, signal } from "@preact/signals-core";
import {
  createRepository,
  Pending,
  Rejected,
  Resolved,
  type Async,
} from "./index";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
}

describe("promise scheduling", () => {
  it("flushes later resolutions in a new batch shared across repositories", async () => {
    const first = createRepository(signal<unknown[]>([]));
    const second = createRepository(signal<unknown[]>([]));
    const requests = Array.from({ length: 4 }, () => deferred<number>());
    const entity = (id: number) => requests[id].promise;
    const snapshots: (number | undefined)[][] = [];
    const disconnect = effect(() => {
      snapshots.push(
        requests.map((_, id) =>
          (id % 2 === 0 ? first : second)
            .query(entity, id)
            .unwrapOrElse(() => undefined)
        )
      );
    });

    try {
      requests[0].resolve(1);
      requests[1].resolve(2);
      await flushPromises();

      expect(snapshots).to.deep.equal([
        [undefined, undefined, undefined, undefined],
        [1, 2, undefined, undefined],
      ]);

      requests[2].resolve(3);
      requests[3].resolve(4);
      await flushPromises();

      expect(snapshots).to.deep.equal([
        [undefined, undefined, undefined, undefined],
        [1, 2, undefined, undefined],
        [1, 2, 3, 4],
      ]);
    } finally {
      disconnect();
    }
  });
});
