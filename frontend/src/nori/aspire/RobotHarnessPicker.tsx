import { useEffect, useRef, useState } from "react";
import { ChevronDown, Copy, Trash2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "@/hooks/use-toast";
import type { AspireApi } from "./api";
import { legacyHarnesses, parseCodexImport, removeLegacyHarness, type HarnessSummary, type SavedHarness } from "./harnesses";

interface Props {
  api?: AspireApi;
  robot?: string;
  owner?: string;
  model: string;
  harness: "codex" | "authored";
  iterate: boolean;
  selected: string;
  onSelect: (id: string) => void;
}

const rowButton = "rounded p-1.5 hover:bg-muted focus-visible:outline";

export function RobotHarnessPicker({ api, robot, owner, model, harness, iterate, selected, onSelect }: Props) {
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<HarnessSummary[]>([]);
  const [legacy, setLegacy] = useState<SavedHarness[]>([]);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  useEffect(() => {
    if (!api || !robot || !owner) return;
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      const rows = await api!.harnesses(robot!, model);
      if (!closed) {
        setEntries(rows.filter((r) => (r.interface === "codex-toolbox-v1") === (harness === "codex"))
          .sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id)));
        setError("");
      }
    }
    async function poll() {
      try { await load(); }
      catch { if (!closed) setError("Could not load robot harnesses."); }
      if (open && !closed) timer = setTimeout(() => void poll(), 5000);
    }
    try { setLegacy(legacyHarnesses(owner, model, harness)); } catch { setLegacy([]); }
    void poll();
    return () => { closed = true; clearTimeout(timer); };
  }, [api, owner, robot, model, harness, open, refresh]);

  const current = entries.find((e) => e.id === selected);
  const empty = iterate ? "Start with an empty toolbox" : "Build a new harness";
  const label = iterate ? "starting harness (optional)" : "robot harness";
  function choose(id: string) { onSelect(id); setOpen(false); }

  async function act(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try { await fn(); }
    catch (e) { toast({ title: e instanceof Error ? e.message : "Harness action failed.", variant: "destructive" }); }
    finally { if (mounted.current) { setBusy(false); setRefresh((v) => v + 1); } }
  }

  async function save(entry: SavedHarness, legacyId?: string) {
    const result = await api!.importHarness(robot!, entry);
    if (legacyId) removeLegacyHarness(owner!, model, legacyId);
    if (mounted.current) choose(result.id);
  }

  function copy(entry: Promise<SavedHarness>) {
    const json = entry.then((e) => JSON.stringify(e, null, 2));
    // Safari requires the clipboard operation to start during the button click.
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      return navigator.clipboard.write([new ClipboardItem({ "text/plain": json.then((text) => new Blob([text], { type: "text/plain" })) })]);
    }
    return json.then((text) => navigator.clipboard.writeText(text));
  }

  const actions = (name: string, copyEntry: () => Promise<SavedHarness>, remove: () => Promise<void>) => <>
    <button type="button" className={rowButton} disabled={busy} aria-label={`Copy ${name}`} title="Copy harness JSON"
      onClick={() => void act(async () => { await copy(copyEntry()); toast({ title: "Harness JSON copied." }); })}>
      <Copy size={14} />
    </button>
    <button type="button" className={rowButton} disabled={busy} aria-label={`Delete ${name}`} title="Delete harness"
      onClick={() => void act(remove)}><Trash2 size={14} /></button>
  </>;

  return <>
    <span>{label}</span>
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`${label}: ${current?.label || (selected ? selected : empty)}`}
          disabled={!owner || !robot || !api} className="flex max-w-72 items-center gap-1 rounded border px-2 py-1">
          <span className="truncate">{current?.label || (selected ? selected : empty)}</span><ChevronDown size={14} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="max-h-80 w-96 max-w-[90vw] overflow-y-auto p-1 text-xs">
        <button type="button" className={`${rowButton} w-full text-left aria-pressed:bg-muted`} aria-pressed={!selected} disabled={busy} onClick={() => choose("")}>{empty}</button>
        {entries.map((e) => <div key={e.id} className="flex items-center border-t">
          <button type="button" className={`${rowButton} min-w-0 flex-1 text-left aria-pressed:bg-muted`} disabled={busy} aria-pressed={selected === e.id}
            onClick={() => choose(e.id)}>
            <span className="block truncate">{e.label}</span>
            <span className="text-muted-foreground">{e.id.slice(-8)} · {e.tool_count} tools{harness === "authored" && (e.interface === "robot-sdk-v1" ? " · robot SDK" : " · legacy primitives")}{e.synced ? "" : " · Pending robot sync"}</span>
          </button>
          {actions(e.label, () => api!.harness(robot!, e.id), async () => {
            if (!window.confirm(`Delete “${e.label}” from ${robot}?`)) return;
            await api!.deleteHarness(robot!, e.id);
            if (mounted.current && selected === e.id) onSelect("");
            toast({ title: "Harness removed from the library. The robot deletes its file on sync." });
          })}
        </div>)}
        {legacy.length > 0 && <p className="border-t px-2 pt-2 font-semibold">Saved in this browser</p>}
        {legacy.map((e) => <div key={e.id} className="flex items-center gap-1 px-1">
          <span className="min-w-0 flex-1 truncate" title={e.label}>{e.label}</span>
          <button type="button" disabled={busy} className={rowButton} onClick={() => void act(() =>
            save({ ...e, id: e.id.replace(/^t-([a-f0-9]{12})$/, "00000000-0000-4000-8000-$1") }, e.id))}>
            Move to {robot}
          </button>
          {actions(e.label, async () => e, async () => {
            if (window.confirm(`Delete “${e.label}” from this browser?`)) removeLegacyHarness(owner!, model, e.id);
          })}
        </div>)}
      </PopoverContent>
    </Popover>
    {error && <span role="alert">{error}</span>}
    {iterate && owner && <label>Import harness JSON <input type="file" accept=".json,application/json"
      disabled={!api || !robot || busy} className="max-w-52" onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) void act(async () => save(parseCodexImport(model, await file.text())));
      }} /></label>}
  </>;
}
