import type { AspireApi } from "./api";
import { RobotHarnessPicker } from "./RobotHarnessPicker";
import { EFFORTS, MODELS, PRIMITIVES, modelSpeeds, type AgentSettings } from "./settings";

const selectStyle = "min-w-0 max-w-full rounded border border-nori-h14131a/20 bg-transparent px-1 py-0.5";
const labelStyle = "flex min-w-0 items-center gap-1.5";

interface Props {
  settings: AgentSettings;
  tune: (patch: Partial<AgentSettings>) => void;
  owner?: string;
  robot?: string;
  api?: AspireApi;
  selected: string;
  hostedHarness?: boolean;
  onSelect: (id: string) => void;
}

export function HarnessSettings({ settings, tune, owner, robot, api, selected, onSelect, hostedHarness = false }: Props) {
  const provider = MODELS.find((m) => m.id === settings.model)!.provider;
  const models = MODELS.filter((model) => model.provider === provider);
  const speeds = modelSpeeds(settings.model);
  function chooseModel(model: AgentSettings["model"], codex = false) {
    onSelect("");
    const harness = codex ? "codex" : settings.harness === "codex" ? "nori" : settings.harness;
    const modelSpeed = modelSpeeds(model).includes(settings.modelSpeed) ? settings.modelSpeed : "standard";
    tune({ model, harness, modelSpeed, iterateHarness: settings.iterateHarness && codex });
  }

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {hostedHarness ? <span>Using the hosted run’s approved harness and model.</span> : <>
        <label className={labelStyle}>provider
          <select className={selectStyle} value={provider}
            onChange={(e) => chooseModel(MODELS.find((m) => m.provider === e.target.value)!.id)}>
            <option>Anthropic</option><option>OpenAI</option>
          </select>
        </label>
        <label className={labelStyle}>model
          <select className={selectStyle} value={settings.harness === "codex" ? `codex/${settings.model}` : settings.model}
            onChange={(e) => chooseModel(e.target.value.replace(/^codex\//, "") as AgentSettings["model"], e.target.value.startsWith("codex/"))}>
            {models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            {provider === "OpenAI" && models.map((m) =>
              <option key={m.id} value={`codex/${m.id}`}>{m.label} (Codex)</option>)}
          </select>
        </label>
      </>}
      <label className={labelStyle}>reasoning effort
        <select className={selectStyle} value={settings.effort}
          onChange={(e) => tune({ effort: e.target.value as AgentSettings["effort"] })}>
          {EFFORTS.map((e) => <option key={e}>{e}</option>)}
        </select>
      </label>
      <label className={labelStyle} title="Faster processing uses premium provider pricing.">
        model speed
        <select className={selectStyle} value={settings.modelSpeed} disabled={speeds.length === 1}
          onChange={(e) => tune({ modelSpeed: e.target.value as AgentSettings["modelSpeed"] })}>
          {speeds.map((speed) => <option key={speed} value={speed}>{speed[0].toUpperCase() + speed.slice(1)}</option>)}
        </select>
      </label>
      {!hostedHarness && <>
        {settings.harness !== "codex" && <label className={labelStyle}>harness
          <select className={selectStyle} value={settings.harness}
            onChange={(e) => { onSelect(""); tune({ harness: e.target.value as AgentSettings["harness"] }); }}>
            <option value="nori">Nori primitives</option>
            <option value="authored">Model-built tools</option>
          </select>
        </label>}
        {settings.harness === "nori" ? (
          <label className={labelStyle} title="Position adds target-based tools such as move_to and locate_object. Jog uses timed movements.">primitives
            <select className={selectStyle} value={settings.primitives}
              onChange={(e) => tune({ primitives: e.target.value as AgentSettings["primitives"] })}>
              {PRIMITIVES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
        ) : (
          <RobotHarnessPicker key={JSON.stringify([owner, robot, settings.model, settings.harness])}
            owner={owner} robot={robot} api={api} model={settings.model} harness={settings.harness}
            iterate={settings.iterateHarness} selected={selected} onSelect={onSelect} />
        )}
      </>}
    </div>
  );
}
