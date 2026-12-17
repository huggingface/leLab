import { describe, expect, it } from "vitest";
import { defaultApiBaseUrl } from "./apiBaseUrl";

const page = (href: string) => {
  const url = new URL(href);
  return { protocol: url.protocol, hostname: url.hostname, origin: url.origin };
};

describe("defaultApiBaseUrl", () => {
  it("talks to the local machine from the HF Space", () => {
    expect(defaultApiBaseUrl(page("https://lerobot-lelab.hf.space/"), false)).toBe("http://localhost:8000");
  });

  it("uses the page's own origin when lelab serves the UI", () => {
    expect(defaultApiBaseUrl(page("http://localhost:8000/"), false)).toBe("http://localhost:8000");
    expect(defaultApiBaseUrl(page("http://192.168.1.20:8000/recording"), false)).toBe("http://192.168.1.20:8000");
    expect(defaultApiBaseUrl(page("http://localhost:9000/"), false)).toBe("http://localhost:9000");
  });

  it("points the Vite dev server at :8000 on the same host", () => {
    expect(defaultApiBaseUrl(page("http://localhost:8080/"), true)).toBe("http://localhost:8000");
    expect(defaultApiBaseUrl(page("http://192.168.1.20:8080/"), true)).toBe("http://192.168.1.20:8000");
  });
});
