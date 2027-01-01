/**
 * A `Date` whose "now" is the moment `at()` names, for code a spec runs in a
 * vm context (`createLoader({ globals: { Date: dateAt(…) } })`). Only "now" is
 * held: `new Date(value)` and the statics are the real ones. Hand it to the
 * context, never to `globalThis`: the runner times tests with its own `Date`.
 */
export function dateAt(at: string | (() => string)): DateConstructor {
  const now = () => Date.parse(typeof at === "function" ? at() : at);
  return new Proxy(Date, {
    construct: (target, args, newTarget) =>
      Reflect.construct(target, args.length ? args : [now()], newTarget),
    get: (target, key) => (key === "now" ? now : Reflect.get(target, key)),
  });
}
