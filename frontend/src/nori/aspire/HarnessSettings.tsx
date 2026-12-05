import { useEffect, useState } from "react";
import { ChevronDown, Copy, Trash2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "@/hooks/use-toast";
import { EFFORTS, MODELS, PRIMITIVES, modelSpeeds, type AgentSettings } from "./settings";
import { HARNESSES_CHANGED, copyHarness, deleteHarness, importCodexHarness, listHarnesses, type SavedHarness } from "./harnesses";

const selectStyle = "min-w-0 max-w-full rounded border border-nori-h14131a/20 bg-transparent px-1 py-0.5";
const labelStyle = "flex min-w-0 items-center gap-1.5";

interface Props {
  settings: AgentSettings;
  tune: (patch: Partial<AgentSettings>) => void;
  owner?: string;
  selected: string;
  hostedHarness?: boolean;
  onSelect: (id: string) => void;
}

export function HarnessSettings({ settings, tune, owner, selected, onSelect, hostedHarness = false }: Props) {
  const provider = MODELS.find((m) => m.id === settings.model)!.provider;
  const models = MODELS.filter((model) => model.provider === provider);
  const speeds = modelSpeeds(settings.model);
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<SavedHarness[]>([]);
  const [storageError, setStorageError] = useState(false);
  const selectedEntry = saved.find((entry) => entry.id === selected);
  const pickerLabel = settings.iterateHarness ? "starting harness (optional)" : "local harness";
  const emptyLabel = settings.iterateHarness ? "Start with an empty toolbox" : "Build a new harness";
  useEffect(() => {
    if (hostedHarness) return;
    function refresh() {
      try {
        const entries = owner && settings.harness !== "nori" ? listHarnesses(owner, settings.model, settings.harness) : [];
        setSaved(entries);
        if (selected && !entries.some((entry) => entry.id === selected)) onSelect("");
        setStorageError(false);
      } catch {
        setSaved([]);
        setStorageError(true);
      }
    }
    refresh();
    window.addEventListener(HARNESSES_CHANGED, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(HARNESSES_CHANGED, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [hostedHarness, owner, settings.model, settings.harness, selected, onSelect]);

  function chooseHarness(id: string) {
    onSelect(id);
    setOpen(false);
  }

  async function copyEntry(id: string) {
    if (!owner) return;
    try {
      await copyHarness(owner, settings.model, id);
      toast({ title: "Harness JSON copied to clipboard." });
    } catch {
      toast({ title: "Could not copy the harness. Check clipboard access.", variant: "destructive" });
    }
  }

  function deleteEntry(entry: SavedHarness) {
    if (!owner || !window.confirm(`Delete “${entry.label}” (${entry.id.slice(0, 8)}) from this browser?`)) return;
    try {
      deleteHarness(owner, settings.model, entry.id);
    } catch {
      toast({ title: "Could not delete the local harness.", variant: "destructive" });
    }
  }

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
          <div className={labelStyle}>
            <span>{pickerLabel}</span>
            <Popover open={open} onOpenChange={setOpen}>
              <PopoverTrigger asChild>
                <button type="button" aria-label={`${pickerLabel}: ${selectedEntry?.label ?? emptyLabel}`}
                  className="flex max-w-72 items-center gap-1 rounded border px-2 py-1">
                  <span className="truncate">{selectedEntry?.label ?? emptyLabel}</span><ChevronDown size={14} />
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" className="max-h-80 w-96 max-w-[90vw] overflow-y-auto p-1 text-xs">
                <button type="button" aria-pressed={!selected} className="w-full rounded p-1.5 text-left hover:bg-muted aria-pressed:bg-muted"
                  onClick={() => chooseHarness("")}>{emptyLabel}</button>
                {saved.map((entry) => <div key={entry.id} className="flex items-center border-t">
                  <button type="button" aria-pressed={selected === entry.id} onClick={() => chooseHarness(entry.id)}
                    className="min-w-0 flex-1 rounded p-1.5 text-left hover:bg-muted aria-pressed:bg-muted">
                    <span className="block truncate">{entry.label}</span>
                    <span className="text-muted-foreground">{entry.id.slice(0, 8)} · {entry.snapshot.tools.length} tools
                      {entry.snapshot.interface === "codex-toolbox-v1" ? " · Codex modules" : entry.snapshot.interface === "robot-sdk-v1" ? " · robot SDK" : " · legacy primitives"}
                    </span>
                  </button>
                  <button type="button" aria-label={`Copy ${entry.label}`} title="Copy harness JSON"
                    className="rounded p-1.5 hover:bg-muted" onClick={() => void copyEntry(entry.id)}><Copy size={14} /></button>
                  <button type="button" aria-label={`Delete ${entry.label}`} title="Delete harness"
                    className="rounded p-1.5 hover:bg-muted" onClick={() => deleteEntry(entry)}><Trash2 size={14} /></button>
                </div>)}
              </PopoverContent>
            </Popover>
          </div>
        )}
        {owner && settings.iterateHarness && <label className={labelStyle}>Import harness JSON
          <input type="file" accept=".json,application/json" className="max-w-52" onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            try {
              const id = importCodexHarness(owner, settings.model, await file.text());
              onSelect(id);
            } catch (err) {
              toast({ title: err instanceof Error ? err.message : "Could not import harness.", variant: "destructive" });
            }
          }} />
        </label>}
        {settings.harness !== "nori" && storageError && <span role="alert">Local harness storage is unavailable.</span>}
      </>}
    </div>
  );
}
