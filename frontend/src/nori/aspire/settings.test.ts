import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HarnessSettings } from "./HarnessSettings";
import { DEFAULT_SETTINGS, iterationSettings, loadGoal, loadSettings, modelSpeeds, parseTableZ, saveGoal, taskFields } from "./settings";

describe("agent settings", () => {
  it("sends the tunables as constraints and a budget a pick can finish in", () => {
    const f = taskFields(DEFAULT_SETTINGS);
    expect(f.budget).toEqual({ seconds: 900, llm_calls: 80 });
    expect(f.constraints).toEqual({ model: "claude-opus-5-5", reasoning_effort: "medium", model_speed: "standard", harness: "nori", operator_presence: true, home: true, allow_base: false, record_episode: true, use_facts: true, use_learned_entries: true, learn: true, speed_factor: 0.3, depth_model: "unidepth_v2_vits", world_session: false, show_thinking: true, primitives: "position" });
  });
  it("keeps referencing previous entries independent of writing new ones", () => {
    vi.stubGlobal("localStorage", { getItem: () => JSON.stringify({ learn: false }) });
    try {
      expect(taskFields(loadSettings()).constraints).toMatchObject({ use_learned_entries: true, learn: false });
      expect(taskFields({ ...DEFAULT_SETTINGS, useLearnedEntries: false }).constraints)
        .toMatchObject({ use_learned_entries: false, learn: true });
    } finally { vi.unstubAllGlobals(); }
  });
  it("inherits the old memory preference until facts are set independently", () => {
    for (const [saved, expected] of [
      [{ useLearnedEntries: false }, false],
      [{ useLearnedEntries: false, useFacts: true }, true],
      [{ useLearnedEntries: true, useFacts: false }, false],
    ] as const) {
      vi.stubGlobal("localStorage", { getItem: () => JSON.stringify(saved) });
      try {
        expect(taskFields(loadSettings()).constraints).toMatchObject({ use_facts: expected, use_learned_entries: saved.useLearnedEntries });
      } finally { vi.unstubAllGlobals(); }
    }
  });
  it("disables the voxel map for RGB-only tasks and preserves the saved map preference", () => {
    const settings = { ...DEFAULT_SETTINGS, worldMap: true };
    const { constraints } = taskFields({ ...settings, depthModel: "none" });
    expect(constraints).toMatchObject({ depth: "none", world_session: false });
    expect(constraints).not.toHaveProperty("depth_model");
    expect(taskFields(settings).constraints.world_session).toBe(true);
  });
  it("sends the primitive set and falls back to the new one on an unknown saved value", () => {
    expect(taskFields(DEFAULT_SETTINGS).constraints.primitives).toBe("position");
    expect(taskFields({ ...DEFAULT_SETTINGS, primitives: "jog" }).constraints.primitives).toBe("jog");
    const store: Record<string, string> = { nori_agent_settings: JSON.stringify({ primitives: "planned" }) };
    vi.stubGlobal("localStorage", { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; } });
    expect(loadSettings().primitives).toBe("position");
    vi.unstubAllGlobals();
  });
  it("offers only the model's processing speeds and keeps effort independent", () => {
    expect(modelSpeeds("claude-sonnet-5-5")).toEqual(["standard"]);
    expect(modelSpeeds("claude-fable-5-2")).toEqual(["standard", "fast"]);
    expect(modelSpeeds("gpt-6.2-sol")).toEqual(["standard", "fast", "ultrafast"]);
    expect(taskFields({ ...DEFAULT_SETTINGS, model: "gpt-6.2-sol", modelSpeed: "ultrafast" }).constraints)
      .toMatchObject({ model_speed: "ultrafast", reasoning_effort: "medium" });
    vi.stubGlobal("localStorage", { getItem: () => JSON.stringify({ model: "claude-sonnet-5-5", modelSpeed: "fast" }) });
    try { expect(loadSettings().modelSpeed).toBe("standard"); } finally { vi.unstubAllGlobals(); }
  });
  it("keeps speed under the worker's 0.8 limit", () => {
    expect(taskFields({ ...DEFAULT_SETTINGS, speed: 1 }).constraints.speed_factor).toBe(0.8);
  });
  it("sends a table height only when one was typed", () => {
    expect(taskFields({ ...DEFAULT_SETTINGS, tableZ: "0.76" }).constraints.table_z).toBe(0.76);
    expect(taskFields(DEFAULT_SETTINGS).constraints).not.toHaveProperty("table_z");
    expect(taskFields(DEFAULT_SETTINGS).constraints).not.toHaveProperty("continue_s");     // off unless asked
    expect(taskFields({ ...DEFAULT_SETTINGS, continueS: 90 }).constraints.continue_s).toBe(90);
    expect(taskFields({ ...DEFAULT_SETTINGS, continueS: 999 }).constraints.continue_s).toBe(300);
  });
  it("submits one hosted iteration task with a per-attempt budget", () => {
    const settings = { ...DEFAULT_SETTINGS, ...iterationSettings(DEFAULT_SETTINGS), continueS: 90, resetTask: " Restore box. " };
    const fields = taskFields(settings);
    expect(fields.constraints).toMatchObject({ harness: "codex-iteration-loop", primitives: "codex-iteration-loop", model: "gpt-6.2-astra",
      reasoning_effort: "high", model_speed: "ultrafast", harness_iteration: { attempts: 6, reset_task: "Restore box." },
      home: true, learn: false, use_learned_entries: false });
    expect(fields.constraints).not.toHaveProperty("continue_s");
    expect(fields.constraints).not.toHaveProperty("training_loop");
    expect(fields.budget).toEqual(taskFields(DEFAULT_SETTINGS).budget);
    expect(() => taskFields({ ...settings, iterationAttempts: 0 })).toThrow();
  });
  it("requests review of an existing hosted task or phase", () => {
    const settings = { ...DEFAULT_SETTINGS, ...iterationSettings(DEFAULT_SETTINGS), iterationAttempts: 1 };
    const id = "a12a20d4-8608-4ee6-94ac-df295615782b";
    for (const ref of [id, id + "/1"]) {
      expect(taskFields(settings, undefined, ref).constraints.harness_iteration).toEqual({ attempts: 1, resume_from: ref });
    }
    expect(() => taskFields(settings, undefined, id + "/0")).toThrow();
    expect(() => taskFields(DEFAULT_SETTINGS, undefined, id)).toThrow();
  });
  it("calls a bad table height invalid instead of guessing", () => {
    expect(parseTableZ("")).toBeNull();
    expect(parseTableZ("76")).toBe("invalid");
    expect(parseTableZ("abc")).toBe("invalid");
  });

  it("keeps the goal being typed for this tab, and forgets an empty one", () => {
    const store: Record<string, string> = {};
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; },
      removeItem: (k: string) => { delete store[k]; },
    });
    saveGoal("pick up the box");
    expect(loadGoal()).toBe("pick up the box");
    saveGoal("");
    expect(loadGoal()).toBe("");
    vi.unstubAllGlobals();
    expect(loadGoal()).toBe("");                          // no storage at all: still works, just forgets
  });
});

describe("model-built harnesses", () => {
  it("copies the full local record and keeps deleted harnesses out of later task polls", async () => {
    const { copyHarness, deleteHarness, listHarnesses, saveHarness } = await import("./harnesses");
    const storage = Object.create({
      getItem(this: Record<string, string>, key: string) { return this[key] ?? null; },
      setItem(this: Record<string, string>, key: string, value: string) { this[key] = value; },
    });
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    try {
      const id = "test-run";
      const snapshot = { version: 1 as const, interface: "codex-toolbox-v1" as const, model: "gpt-6.2-astra",
        revision: 3, tools: [{ name: "arm", description: "arm.py", source: "def lift():\n    return 1\n" }] };
      for (const owner of ["alice", "bob"]) saveHarness(owner, id, "Pick", snapshot);
      await copyHarness("alice", snapshot.model, id);
      expect(JSON.parse(writeText.mock.calls[0][0])).toEqual({ id, label: "Pick", snapshot });
      deleteHarness("alice", snapshot.model, id);
      saveHarness("alice", id, "Pick", { ...snapshot, revision: 4 });
      expect(listHarnesses("alice", snapshot.model, "codex")).toEqual([]);
      expect(listHarnesses("bob", snapshot.model, "codex")).toHaveLength(1);
      await expect(copyHarness("alice", snapshot.model, id)).rejects.toThrow("unavailable");
    } finally { vi.unstubAllGlobals(); }
  });

  it("loads a specific local run only for its account and model", async () => {
    const { saveHarness, listHarnesses } = await import("./harnesses");
    const storage = Object.create({
      getItem(this: Record<string, string>, key: string) { return this[key] ?? null; },
      setItem(this: Record<string, string>, key: string, value: string) { this[key] = value; },
    });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("window", new EventTarget());
    try {
      const settings = { ...DEFAULT_SETTINGS, model: "gpt-6.2-astra", effort: "xhigh", harness: "authored" } as const;
      const tool = { name: "offset", description: "Apply offset", source: "return args['x'] + 1" };
      const snapshot = { version: 1, model: settings.model, revision: 2, tools: [tool] } as const;
      const saved = { ...snapshot, tools: [...snapshot.tools] };
      saveHarness("alice", "first", "Pick", saved);
      saveHarness("alice", "second", "Place", { ...saved, interface: "robot-sdk-v1" });
      saveHarness("alice", "first", "Pick", { ...saved, revision: 1 });
      const codex = { ...saved, interface: "codex-toolbox-v1" } as const;
      saveHarness("alice", "third", "Codex run", codex);
      expect(listHarnesses("alice", settings.model, "codex").map(h => h.id)).toEqual(["third"]);
      expect(taskFields({ ...settings, harness: "codex" }, codex).constraints.saved_harness).toEqual(codex);
      expect(() => taskFields(settings, codex)).toThrow();
      const all = listHarnesses("alice", settings.model);
      expect(all.map((h) => h.id)).toEqual(["first", "second"]);
      expect(taskFields(settings, all[1].snapshot).constraints.saved_harness).toMatchObject({ interface: "robot-sdk-v1" });
      expect(listHarnesses("bob", settings.model)).toEqual([]);
      expect(listHarnesses("alice", DEFAULT_SETTINGS.model)).toEqual([]);
      expect(taskFields(settings, all[0].snapshot).constraints).toMatchObject({
        model: settings.model, reasoning_effort: "xhigh", harness: "authored", saved_harness: saved,
      });
      expect(taskFields(settings).constraints).toMatchObject({ harness: "authored", primitives: "authored" });
      expect(taskFields(settings, all[0].snapshot).constraints.primitives).toBe("authored");
      expect(taskFields(settings).constraints).not.toHaveProperty("saved_harness");
      expect(() => taskFields(DEFAULT_SETTINGS, saved)).toThrow();
    } finally { vi.unstubAllGlobals(); }
  });
});

it("keeps the Codex runtime separate from its billable model and preserves the task budget", () => {
  const settings = { ...DEFAULT_SETTINGS, model: "gpt-6.2-astra", harness: "codex", llmCalls: 17 } as const;
  const html = renderToStaticMarkup(createElement(HarnessSettings, { settings, selected: "", tune: vi.fn(), onSelect: vi.fn() }));
  expect(html).toMatch(/<option value="codex\/gpt-6.2-astra" selected="">GPT-6.2 Astra \(Codex\)<\/option>/);
  expect(html).toContain("GPT-6.2 Sol (Codex)");
  expect(taskFields(settings)).toMatchObject({
    budget: { llm_calls: 17 },
    constraints: { model: "gpt-6.2-astra", harness: "codex", primitives: "codex" },
  });
});

it("uses the hosted harness on resume and only offers a starting toolbox for a fresh iteration", () => {
  const settings = { ...DEFAULT_SETTINGS, ...iterationSettings(DEFAULT_SETTINGS) };
  const props = { settings, owner: "user", selected: "older-local-pick", tune: vi.fn(), onSelect: vi.fn() };
  const fresh = renderToStaticMarkup(createElement(HarnessSettings, props));
  expect(fresh).toContain("starting harness (optional)");
  expect(fresh).toContain("Start with an empty toolbox");
  const resumed = renderToStaticMarkup(createElement(HarnessSettings, { ...props, hostedHarness: true }));
  expect(resumed).toContain("approved harness and model");
  expect(resumed).not.toContain("Build a new harness");
  expect(resumed).not.toContain("starting harness");
  expect(resumed).not.toContain("Import harness JSON");
  expect(resumed).toContain("reasoning effort");
  const id = "a12a20d4-8608-4ee6-94ac-df295615782b/1";
  const { constraints } = taskFields(settings, { version: 1, revision: 1, model: "different-model", tools: [] }, id);
  expect(constraints.harness_iteration).toMatchObject({ resume_from: id });
  expect(constraints).not.toHaveProperty("saved_harness");
});
