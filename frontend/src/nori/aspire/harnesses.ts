export interface HarnessSnapshot {
  version: 1;
  interface?: "robot-sdk-v1" | "nori-primitives-v1" | "codex-toolbox-v1";
  model: string;
  revision: number;
  tools: { name: string; description: string; source: string }[];
}

export interface SavedHarness {
  id: string;
  label: string;
  snapshot: HarnessSnapshot;
}

export interface HarnessSummary {
  id: string;
  label: string;
  interface: HarnessSnapshot["interface"] | null;
  tool_count: number;
  synced: boolean;
}

function prefix(owner: string, model: string) {
  return `nori:agent-harness:${encodeURIComponent(owner)}:${model}:`;
}

function parse(value: string | null, model: string): SavedHarness | null {
  if (!value || value === "null") return null;
  try {
    const entry = JSON.parse(value);
    const s = entry?.snapshot;
    if (typeof entry.id === "string" && typeof entry.label === "string" && s?.version === 1 && s.model === model
      && Number.isInteger(s.revision) && Array.isArray(s.tools) && (s.tools.length > 0 || s.interface === "codex-toolbox-v1")
      && s.tools.every((t: HarnessSnapshot["tools"][number]) =>
        t && typeof t.name === "string" && typeof t.description === "string" && typeof t.source === "string")) return entry;
  } catch { /* ignore an unreadable entry */ }
  return null;
}

export function parseCodexImport(model: string, json: string): SavedHarness {
  const entry = parse(json, model);
  if (entry?.snapshot.interface !== "codex-toolbox-v1") throw new Error("Choose a Codex harness JSON exported for the selected model.");
  return { ...entry, id: crypto.randomUUID() };
}

// Older Lab versions did not record a destination serial for browser snapshots.
export function removeLegacyHarness(owner: string, model: string, id: string) {
  localStorage.setItem(prefix(owner, model) + id, "null");
}

export function legacyHarnesses(owner: string, model: string, harness: "authored" | "codex" = "authored"): SavedHarness[] {
  const group = prefix(owner, model);
  const entries: SavedHarness[] = [];
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(group)) continue;
    const entry = parse(localStorage.getItem(key), model);
    if (entry && (entry.snapshot.tools.length > 0 || harness === "codex") && (entry.snapshot.interface === "codex-toolbox-v1") === (harness === "codex")) entries.push(entry);
  }
  return entries.sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
}
