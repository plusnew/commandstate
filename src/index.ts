import type { ReadonlySignal, Signal } from "@preact/signals-core";
import { untracked } from "@preact/signals-core";
import { effect } from "@preact/signals-core";
import { batch } from "@preact/signals-core";
import { computed } from "@preact/signals-core";
import { signal } from "@preact/signals-core";
import { type Async, Pending, Rejected, Resolved } from "./Async";
import { schedule } from "./scheduler";

export { Async, Pending, Rejected, Resolved } from "./Async";

export type DataProvider = {
  createBranch: (commands: ReadonlySignal<unknown[]>) => DataProvider;
  createCacheBreaker: () => DataProvider;
  query: <T, U>(method: (parameter: T) => Promise<U>, parameter: T) => Async<U>;
  invalidateCache: <T, U>(
    method: (parameter: T) => Promise<U>,
    parameter?: T
  ) => void;
};

type PromiseType<T extends Promise<any>> = T extends Promise<infer U>
  ? U
  : never;

export type Reducer<T extends (parameter: any) => Promise<any>> = (opt: {
  parameter: Parameters<T>[0];
  state: PromiseType<ReturnType<T>>;
  command: unknown;
}) => PromiseType<ReturnType<T>>;

type Repository = DataProvider & {
  addReducer: <T extends (parameter: any) => any>(
    method: T,
    reducer: Reducer<T>
  ) => Repository;
};

export function createRepository(
  commands: ReadonlySignal<unknown[]>
): Repository {
  const dataProviderState = new Map<
    (parameter: any) => Promise<any>,
    {
      [request: string]: {
        signal: Signal<any>;
        cacheValid: Signal<boolean>;
        index: number;
      };
    }
  >();

  const reducers = new Map<(parameter: any) => Promise<any>, Reducer<any>>();

  const query = <T, U>(
    api: (parameter: T) => Promise<U>,
    parameter: T
  ): Async<U> => {
    let dataProviderStateValue = dataProviderState.get(api);

    if (dataProviderStateValue === undefined) {
      dataProviderStateValue = {};
      dataProviderState.set(api, dataProviderStateValue);
    }

    const serializedParameter = JSON.stringify(parameter); // @TODO improve serializer, stringify doesn always produce the same results in case of different orders

    if (serializedParameter in dataProviderStateValue === false) {
      const dataProviderStateValueRequest = (dataProviderStateValue[
        serializedParameter
      ] = {
        signal: signal(Pending<U>()),
        cacheValid: signal(true),
        index: commands.peek().length,
      });

      api(parameter).then(
        (response) =>
          schedule(() => {
            dataProviderStateValueRequest.signal.value = Resolved(response);
          }),
        (error) =>
          schedule(() => {
            dataProviderStateValueRequest.signal.value = Rejected(error);
          })
      );

      effect(() =>
        batch(() => {
          const reducer: Reducer<(parameter: T) => Promise<U>> | undefined =
            reducers.get(api);

          if (reducer) {
            while (
              dataProviderStateValueRequest.index < commands.value.length
            ) {
              dataProviderStateValueRequest.signal.value =
                dataProviderStateValueRequest.signal.value.map((state) =>
                  reducer({
                    command:
                      commands.value[dataProviderStateValueRequest.index],
                    parameter,
                    state,
                  })
                );

              dataProviderStateValueRequest.index++;
            }
          }
        })
      );
    } else if (
      dataProviderStateValue[serializedParameter].cacheValid.value === false
    ) {
      const request = dataProviderStateValue[serializedParameter];
      untracked(() =>
        batch(() => {
          request.cacheValid.value = true;
          request.index = commands.peek().length;
          request.signal.value = request.signal.peek().match({
            Resolved: (value: U) => Pending(value),
            Pending: (value: U | undefined) => Pending(value),
            Rejected: () => Pending<U>(),
          });

          api(parameter).then(
            (response) =>
              schedule(() => {
                request.signal.value = Resolved(response);
              }),
            (error) =>
              schedule(() => {
                request.signal.value = Rejected(error);
              })
          );
        })
      );
    }

    dataProviderStateValue[serializedParameter].cacheValid.value;
    return dataProviderStateValue[serializedParameter].signal.value;
  };

  function invalidateCache<T, U>(
    api: (parameter: T) => Promise<U>,
    parameter?: T
  ) {
    const dataProviderStateValue = dataProviderState.get(api);

    if (dataProviderStateValue !== undefined) {
      if (arguments.length > 1) {
        const serializedParameter = JSON.stringify(parameter); // @TODO improve serializer, stringify doesn always produce the same results in case of different orders

        if (serializedParameter in dataProviderStateValue) {
          dataProviderStateValue[serializedParameter].cacheValid.value = false;
        }
      } else {
        batch(() => {
          for (const serializedParameter in dataProviderStateValue) {
            dataProviderStateValue[serializedParameter].cacheValid.value =
              false;
          }
        });
      }
    }
  }

  const repostory: Repository = {
    createBranch(commands) {
      return createBranch(repostory, reducers, commands);
    },
    createCacheBreaker() {
      return createCacheBreaker(repostory, reducers);
    },
    query,
    invalidateCache,
    addReducer(api, reducer) {
      reducers.set(api, reducer);
      return repostory;
    },
  };

  return repostory;
}

function createBranch(
  dataProvider: DataProvider,
  reducers: Map<(parameter: any) => Promise<any>, Reducer<any>>,
  commands: ReadonlySignal<unknown[]>
): DataProvider {
  const dataProviderState = new Map<
    (parameter: any) => Promise<any>,
    { [request: string]: Signal<any> }
  >();

  const query = <T, U>(
    api: (parameter: T) => Promise<U>,
    parameter: T
  ): Async<U> => {
    let dataProviderStateValue = dataProviderState.get(api);

    if (dataProviderStateValue === undefined) {
      dataProviderStateValue = {};
      dataProviderState.set(api, dataProviderStateValue);
    }

    const serializedParameter = JSON.stringify(parameter); // @TODO improve serializer, stringify doesn always produce the same results in case of different orders

    if (serializedParameter in dataProviderStateValue === false) {
      dataProviderStateValue[serializedParameter] = computed(() => {
        const value = dataProvider.query(api, parameter);

        const reducer: Reducer<(parameter: T) => Promise<U>> | undefined =
          reducers.get(api);
        if (reducer === undefined) {
          return value;
        }

        return value.map((value) =>
          commands.value.reduce<U>(
            (accumulator, command) =>
              reducer({
                command,
                parameter,
                state: accumulator,
              }),
            value
          )
        );
      });
    }
    return dataProviderStateValue[serializedParameter].value;
  };

  const branch: DataProvider = {
    query,
    createBranch(commands) {
      return createBranch(branch, reducers, commands);
    },
    createCacheBreaker() {
      return createCacheBreaker(branch, reducers);
    },
    invalidateCache: dataProvider.invalidateCache,
  };

  return branch;
}

function createCacheBreaker(
  dataProvider: DataProvider,
  reducers: Map<(parameter: any) => Promise<any>, Reducer<any>>
): DataProvider {
  const cache = new Map<(parameter: any) => Promise<any>, string[]>();
  function invalidateCache<T, U>(
    api: (parameter: T) => Promise<U>,
    parameter?: T
  ) {
    const serializedParameter = JSON.stringify(parameter); // @TODO improve serializer, stringify doesn always produce the same results in case of different orders
    let cacheValue = cache.get(api);

    if (cacheValue === undefined) {
      cacheValue = [];
      cache.set(api, cacheValue);
    }

    const hasSeenRequest = cacheValue.includes(serializedParameter);
    if (hasSeenRequest === false) {
      cacheValue.push(serializedParameter);
    }
    if (arguments.length > 1) {
      dataProvider.invalidateCache(api, parameter);
    } else {
      dataProvider.invalidateCache(api);
    }
  }

  const cacheBreaker: DataProvider = {
    invalidateCache: invalidateCache,
    createBranch(commands) {
      return createBranch(cacheBreaker, reducers, commands);
    },
    createCacheBreaker() {
      return createCacheBreaker(cacheBreaker, reducers);
    },
    query(api, parameter) {
      if (!cache.get(api)?.includes(JSON.stringify(parameter))) {
        untracked(() => invalidateCache(api, parameter));
      }
      return dataProvider.query(api, parameter);
    },
  };

  return cacheBreaker;
}
