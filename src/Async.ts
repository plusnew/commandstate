export abstract class Async<T> {
  abstract map<U>(cb: (value: T, isLoading: boolean) => U): Async<U>;
  abstract unwrapOrElse<U>(cb: () => U): T | U;
  abstract flatten(): Async<T extends Async<infer U> ? U : T>;
  abstract isLoading: boolean;
  public flatMap<U>(cb: (value: T, isLoading: boolean) => U) {
    return this.map(cb).flatten();
  }
  public catch<U>(_cb: (error: unknown) => U): Async<T | U> {
    return this;
  }
  abstract match<U>(cases: {
    Resolved: (value: T) => U;
    Pending: (value: T | undefined) => U;
    Rejected: (error: unknown) => U;
  }): U;
}

// Pending
class Pending_<T> extends Async<T> {
  private value: T | undefined;

  constructor(value?: T) {
    super();
    this.value = value;
  }

  isLoading = true;

  map<U>(cb: (value: T, isLoading: boolean) => U): Async<U> {
    return this.value === undefined
      ? (this as any)
      : Pending<U>(cb(this.value, true));
  }
  unwrapOrElse<U>(cb: () => U): T | U {
    return this.value === undefined ? cb() : this.value;
  }

  flatten(): Async<T extends Async<infer U> ? U : T> {
    return this.value === undefined
      ? (this as any)
      : this.value instanceof Async
      ? (this.value.match({
          Resolved: (value) => Pending(value),
          Pending: (value) => Pending(value),
          Rejected: () => Pending(),
        }) as any)
      : (this as any);
  }
  match<U>(cases: { Pending: (value: T | undefined) => U }): U {
    return cases.Pending(this.value);
  }
}
export function Pending<T = never>(value?: T): Async<T> {
  return new Pending_(value);
}

// Resolved
class Resolved_<T> extends Async<T> {
  private value: T;

  constructor(value: T) {
    super();
    this.value = value;
  }

  isLoading = false;

  map<U>(cb: (value: T, isLoading: boolean) => U): Async<U> {
    return Resolved<U>(cb(this.value, false));
  }
  unwrapOrElse(): T {
    return this.value;
  }
  flatten(): Async<T extends Async<infer U> ? U : T> {
    return this.value instanceof Async ? (this.value as any) : (this as any);
  }
  match<U>(cases: { Resolved: (value: T) => U }): U {
    return cases.Resolved(this.value);
  }
}
export function Resolved<T>(value: T): Async<T> {
  return new Resolved_(value);
}

// Rejected
class Rejected_<T> extends Async<T> {
  private error: unknown;

  constructor(value: unknown) {
    super();
    this.error = value;
  }

  isLoading = false;

  map<U>(_cb: (value: T, isLoading: boolean) => U): Async<U> {
    return this as any;
  }
  unwrapOrElse(): never {
    throw this.error;
  }
  flatten(): Async<any> {
    return this;
  }
  public catch<U>(cb: (error: unknown) => U): Async<T | U> {
    return Resolved(cb(this.error));
  }
  match<U>(cases: { Rejected: (error: unknown) => U }): U {
    return cases.Rejected(this.error);
  }
}
export function Rejected<T = never>(value: any): Async<T> {
  return new Rejected_(value);
}
