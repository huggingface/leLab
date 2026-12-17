import { afterEach, describe, expect, it, vi } from "vitest";
import { randomUuid } from "./randomUuid";

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("randomUuid", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses crypto.randomUUID when the page has it", () => {
    expect(randomUuid()).toMatch(V4);
  });

  it("builds a v4 UUID in an insecure context without crypto.randomUUID", () => {
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });

    const a = randomUuid();
    const b = randomUuid();

    expect(a).toMatch(V4);
    expect(b).toMatch(V4);
    expect(a).not.toBe(b);
  });
});
