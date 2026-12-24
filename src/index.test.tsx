import { expect } from "@esm-bundle/chai";
import { batch, computed, effect, signal } from "@preact/signals-core";
import { createRepository, type Reducer } from "./index";

async function flushPromises() {
  // Allow both the promise handlers and their scheduled batch to finish.
  await Promise.resolve();
  await Promise.resolve();
}

describe("api", () => {
  it("repository and branch handling", async () => {
    const repositoryCommands = signal<unknown[]>([]);
    const branchCommands = signal<unknown[]>([]);
    class Increment {
      public payload: { id: number };
      constructor(id: number) {
        this.payload = { id };
      }
    }

    const entity = (parameter: { id: number }) =>
      Promise.resolve({ id: parameter.id, value: parameter.id });

    const reducer: Reducer<typeof entity> = ({ state, command, parameter }) => {
      if (command instanceof Increment && command.payload.id === parameter.id) {
        return { id: state.id, value: state.value + 1 };
      }
      return state;
    };

    const repository = createRepository(repositoryCommands).addReducer(
      entity,
      reducer
    );
    const branch = repository.createBranch(branchCommands);
    const firstNested = computed(() =>
      branch.query(entity, { id: 1 }).unwrapOrElse(() => undefined)
    );
    const secondNested = computed(() =>
      branch.query(entity, { id: 3 }).unwrapOrElse(() => undefined)
    );
    const firstNotNested = computed(() =>
      repository.query(entity, { id: 1 }).unwrapOrElse(() => undefined)
    );

    expect(firstNested.value).to.equal(undefined);
    expect(secondNested.value).to.equal(undefined);
    expect(firstNotNested.value).to.equal(undefined);

    await flushPromises();

    let firstNestedExpectedResult = 1;
    let firstNestedEffectCounter = 0;
    let secondEffectCounter = 0;
    let firstNotNestedExpectedResult = 1;
    let firstNotNestedEffectCounter = 0;

    const disconnectFirstNested = effect(() => {
      firstNestedEffectCounter++;
      expect(firstNested.value).to.deep.equal({
        id: 1,
        value: firstNestedExpectedResult,
      });
    });
    const disconnectSecond = effect(() => {
      secondEffectCounter++;
      expect(secondNested.value).to.deep.equal({ id: 3, value: 3 });
    });
    const disconnectFirstNotNested = effect(() => {
      firstNotNestedEffectCounter++;
      expect(firstNotNested.value).to.deep.equal({
        id: 1,
        value: firstNotNestedExpectedResult,
      });
    });

    expect(firstNestedEffectCounter).to.equal(1);
    expect(secondEffectCounter).to.equal(1);
    expect(firstNotNestedEffectCounter).to.equal(1);

    firstNestedExpectedResult = 2;
    branchCommands.value = [new Increment(1)];

    expect(firstNestedEffectCounter).to.equal(2);
    expect(secondEffectCounter).to.equal(1);
    expect(firstNotNestedEffectCounter).to.equal(1);

    firstNestedExpectedResult = 2;
    firstNotNestedExpectedResult = 2;
    batch(() => {
      const commands = branchCommands.peek();
      branchCommands.value = [];
      repositoryCommands.value = commands;
    });

    expect(firstNestedEffectCounter).to.lessThanOrEqual(3);
    expect(secondEffectCounter).to.equal(1);
    expect(firstNotNestedEffectCounter).to.equal(2);

    disconnectFirstNested();
    disconnectSecond();
    disconnectFirstNotNested();
  });

  it("cachebreaker", async () => {
    const repositoryCommands = signal<unknown[]>([]);
    let entityResultExpectedResult = 5;
    let entityResultEffectCounter = 0;

    const entity = (parameter: { id: number }) =>
      Promise.resolve({ id: parameter.id, value: entityResultExpectedResult });

    const repository = createRepository(repositoryCommands);
    const entityResult = computed(() =>
      repository.query(entity, { id: 1 }).unwrapOrElse(() => undefined)
    );

    expect(entityResult.value).to.equal(undefined);
    await flushPromises();

    const disconnectEntityResultDisconnect = effect(() => {
      entityResultEffectCounter++;
      expect(entityResult.value).to.deep.equal({
        id: 1,
        value: entityResultExpectedResult,
      });
    });

    expect(entityResultEffectCounter).to.equal(1);

    const cachebreaker = repository.createCacheBreaker();
    entityResultExpectedResult = 10;

    const unrelatedEntity = computed(() =>
      cachebreaker.query(entity, { id: 2 }).unwrapOrElse(() => undefined)
    );

    expect(unrelatedEntity.value).to.equal(undefined);
    await flushPromises();

    // When cachebreaker has seen an unrelated entity, it should not trigger anything
    expect(unrelatedEntity.value).to.deep.equal({
      id: 2,
      value: entityResultExpectedResult,
    });
    expect(entityResultEffectCounter).to.equal(1);

    const cachebrokenEntity = computed(() =>
      cachebreaker.query(entity, { id: 1 }).unwrapOrElse(() => undefined)
    );

    expect(cachebrokenEntity.value).to.deep.equal({ id: 1, value: 5 });
    expect(entityResultEffectCounter).to.equal(1);
    await flushPromises();

    // When cachebreaker sees a request for the first time, it should force remount
    expect(cachebrokenEntity.value).to.deep.equal({
      id: 1,
      value: entityResultExpectedResult,
    });
    expect(entityResultEffectCounter).to.equal(2);

    entityResultExpectedResult = 20;

    const seenCacheBroken = computed(() =>
      cachebreaker.query(entity, { id: 1 }).unwrapOrElse(() => undefined)
    );
    // When cachebreaker sees a request for another time, it should not trigger anything
    expect(seenCacheBroken.value).to.deep.equal({
      id: 1,
      value: 10,
    });
    await flushPromises();
    expect(seenCacheBroken.value).to.deep.equal({ id: 1, value: 10 });
    expect(entityResultEffectCounter).to.equal(2);

    disconnectEntityResultDisconnect();
  });

  it("invalidate cache", async () => {
    const repositoryCommands = signal<unknown[]>([]);
    class Increment {
      public payload: { id: number };
      constructor(id: number) {
        this.payload = { id };
      }
    }

    const mountIndex: { [id: number]: number } = {};

    const entity = (parameter: { id: number }) => {
      if (parameter.id in mountIndex === false) {
        mountIndex[parameter.id] = 0;
      }
      mountIndex[parameter.id]++;

      return Promise.resolve({
        id: parameter.id,
        value: mountIndex[parameter.id],
      });
    };
    const repository = createRepository(repositoryCommands).addReducer(
      entity,
      ({ command, parameter, state }) => {
        if (
          command instanceof Increment &&
          command.payload.id === parameter.id
        ) {
          return { id: state.id, value: state.value + 1 };
        }
        return state;
      }
    );

    const entityResult1 = computed(() => repository.query(entity, { id: 1 }));
    const entityResult2 = computed(() => repository.query(entity, { id: 2 }));

    expect(entityResult1.value.isLoading).to.equal(true);
    expect(entityResult2.value.isLoading).to.equal(true);
    await flushPromises();

    expect(entityResult1.value.isLoading).to.equal(false);
    expect(entityResult2.value.isLoading).to.equal(false);
    expect(
      entityResult1.value.unwrapOrElse(() => {
        throw new Error("not loaded");
      })
    ).to.deep.equal({ id: 1, value: 1 });
    expect(
      entityResult2.value.unwrapOrElse(() => {
        throw new Error("not loaded");
      })
    ).to.deep.equal({ id: 2, value: 1 });
    expect(mountIndex[1]).to.equal(1);
    expect(mountIndex[2]).to.equal(1);

    repository.invalidateCache(entity, { id: 1 });

    expect(mountIndex[1]).to.equal(1);
    expect(mountIndex[2]).to.equal(1);
    expect(entityResult1.value.isLoading).to.equal(true);
    expect(entityResult1.value.unwrapOrElse(() => undefined)).to.deep.equal({
      id: 1,
      value: 1,
    });
    expect(entityResult2.value.isLoading).to.equal(false);
    await flushPromises();

    expect(entityResult1.value.isLoading).to.equal(false);

    expect(
      entityResult1.value.unwrapOrElse(() => {
        throw new Error("not loaded");
      })
    ).to.deep.equal({ id: 1, value: 2 });
    expect(
      entityResult2.value.unwrapOrElse(() => {
        throw new Error("not loaded");
      })
    ).to.deep.equal({ id: 2, value: 1 });
    expect(mountIndex[1]).to.equal(2);
    expect(mountIndex[2]).to.equal(1);

    repository.invalidateCache(entity);

    expect(mountIndex[1]).to.equal(2);
    expect(mountIndex[2]).to.equal(1);
    expect(entityResult1.value.isLoading).to.equal(true);
    expect(entityResult2.value.isLoading).to.equal(true);
    expect(entityResult1.value.unwrapOrElse(() => undefined)).to.deep.equal({
      id: 1,
      value: 2,
    });
    expect(entityResult2.value.unwrapOrElse(() => undefined)).to.deep.equal({
      id: 2,
      value: 1,
    });
    await flushPromises();

    expect(entityResult1.value.isLoading).to.equal(false);
    expect(entityResult2.value.isLoading).to.equal(false);
    expect(
      entityResult1.value.unwrapOrElse(() => {
        throw new Error("not loaded");
      })
    ).to.deep.equal({ id: 1, value: 3 });
    expect(
      entityResult2.value.unwrapOrElse(() => {
        throw new Error("not loaded");
      })
    ).to.deep.equal({ id: 2, value: 2 });

    expect(mountIndex[1]).to.equal(3);
    expect(mountIndex[2]).to.equal(2);
  });
});
