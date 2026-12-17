import { isHostedSpaceHostname } from "@/lib/isHostedSpace";

const LOCAL_API_PORT = 8000;

type PageLocation = Pick<Location, "protocol" | "hostname" | "origin">;

/**
 * Where the API lives when neither `?api=` nor a saved URL says otherwise.
 *
 * - The HF Space serves only the UI and talks to the user's own machine.
 * - `lelab --dev` serves the UI from Vite, next to the API on :8000 of the same host.
 * - `lelab` serves the UI and the API from one origin, which may be a LAN address
 *   (`lelab --host 0.0.0.0`) or a custom port (`lelab --port`).
 */
export const defaultApiBaseUrl = (page: PageLocation, isDev: boolean): string => {
  if (isHostedSpaceHostname(page.hostname)) return `http://localhost:${LOCAL_API_PORT}`;
  if (isDev) return `${page.protocol}//${page.hostname}:${LOCAL_API_PORT}`;
  return page.origin;
};
