import { beforeEach } from "vitest";

export const nativeFetch = globalThis.fetch;

beforeEach(() => {
  globalThis.fetch = (async () => {
    throw new Error("unexpected network call; pass deps.fetch");
  }) as typeof fetch;
});
