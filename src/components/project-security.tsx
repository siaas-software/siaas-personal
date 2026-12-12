"use client";
import { useEffect, useRef, useState } from "react";
import { AdvancedDisclosure, PermissionSelector, SaveStatus } from "./settings-controls";
import { Button, Select, Input } from "@fluentui/react-components";
import type { Assistant } from "@/lib/catalog";
import type {
  ToolPermissionRule,
  ToolDecision,
} from "@/lib/tool-permission-gateway";
import type { ApprovalView } from "@/lib/local/operation-approval";
import type { ExecutionEventRecord } from "@/lib/local/execution-events";

type Props = { projectId: string; assistants: Assistant[]; italian: boolean };
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    cache: "no-store",
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

const labels: Record<string, [string, string]> = {
  media_generate: ["Generate an image on this computer’s CPU", "Generare un’immagine con la CPU di questo computer"],
  media_process: ["Process local media", "Elaborare file multimediali locali"],
  mcp_call:["Call external MCP tool","Eseguire lo strumento MCP esterno"],
  list_sources: ["List available sources", "Elencare le fonti disponibili"],
  search_documents: ["Search documents", "Cercare nei documenti"],
  read_document: ["Read document passages", "Leggere parti di un documento"],
  retrieve_sources: ["Retrieve sources", "Consultare le fonti"],
  inspect_datasets: [
    "Inspect dataset structure",
    "Consultare la struttura dei dati",
  ],
  query_datasets: ["Run dataset calculation", "Eseguire il calcolo sui dati"],
  calculate_dataset: [
    "Calculate on a dataset",
    "Calcolare su un insieme di dati",
  ],
  plan_dataset_query: [
    "Plan dataset calculation",
    "Preparare il calcolo sui dati",
  ],
  create_report: ["Create report", "Creare un report"],
};

const mediaLabels: Record<string, [string, string]> = {
  resize: ["Resize an image", "Ridimensionare un’immagine"],
  compose: ["Place two images side by side", "Affiancare due immagini"],
  overlay: ["Overlay one image on another", "Sovrapporre un’immagine a un’altra"],
  "photos-to-video": ["Create a video from photos", "Creare un video dalle foto"],
  transition: ["Create a video with a crossfade", "Creare un video con dissolvenza"],
  transcode: ["Transcode a video", "Ricodificare un video"],
  "join-videos": ["Join two videos", "Unire due video"],
  inspect: ["Inspect local media", "Ispezionare un file multimediale"],
};

export function approvalLabel(item: Pick<ApprovalView, "operation" | "parameters">, italian: boolean) {
  const language = italian ? 1 : 0;
  if (item.operation === "media_process" || item.operation === "media_generate") {
    try {
      const parameters = JSON.parse(item.parameters);
      if (item.operation === "media_generate" && parameters?.profile === "sdxs-vulkan0-qualification-v1")
        return italian ? "Provare la generazione di un’immagine di 256 × 256 pixel con Vulkan su Windows" : "Test 256 × 256 image generation with Vulkan on Windows";
      const kind = parameters?.kind;
      if (item.operation === "media_process" && typeof kind === "string" && Object.hasOwn(mediaLabels, kind))
        return mediaLabels[kind][language];
    } catch {
      // Keep the operation name visible when parameters are unavailable.
    }
  }
  return labels[item.operation]?.[language] ?? item.operation;
}

export function ApprovalRequests({ projectId, assistants, italian, assistantId, conversation }: Props & {
  assistantId?: string;
  conversation?: string;
}) {
  const [items, setItems] = useState<ApprovalView[]>([]);
  const [notice, setNotice] = useState("");
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  const previous = useRef<ApprovalView[]>([]);
  const deciding = useRef(false);
  const revision = useRef(0);
  const url = "/api/projects/" + projectId + "/approvals";
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const current = revision.current;
      try {
        const {pending} = await request<{pending: ApprovalView[]}>(url, {signal: controller.signal});
        if (!controller.signal.aborted && !deciding.current && revision.current === current) {
          const scoped = pending.filter(row => row.projectId === projectId && (assistantId
            ? !row.delegated && row.assistantId === assistantId && row.sessionId === conversation
            : row.delegated));
          const removed = previous.current.find(old => !scoped.some(row => row.id === old.id));
          const stamp = Date.now();
          if (removed) setNotice(removed.expiresAt <= stamp
            ? (italian ? "Approvazione scaduta." : "Approval expired.")
            : (italian ? "La richiesta non è più in attesa." : "Request is no longer pending."));
          previous.current = scoped;
          setItems(scoped);
          setNow(stamp);
          setOffline(false);
        }
      } catch {
        if (!controller.signal.aborted) setOffline(true);
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 1000);
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [url, projectId, assistantId, conversation, italian]);
  async function decide(item: ApprovalView, outcome: "approved" | "rejected" | "cancelled") {
    if (deciding.current || offline || Date.now() >= item.expiresAt) return;
    deciding.current = true;
    revision.current++;
    setBusy(true);
    try {
      await request(url, {method: "POST", body: JSON.stringify({id: item.id, outcome})});
      previous.current = previous.current.filter(row => row.id !== item.id);
      setItems(previous.current);
      const messages = {
        approved: ["Approval recorded.", "Approvazione registrata."],
        rejected: ["Operation rejected.", "Operazione rifiutata."],
        cancelled: ["Operation cancelled.", "Operazione annullata."],
      };
      setNotice(messages[outcome][italian ? 1 : 0]);
    } catch {
      setOffline(true);
      setNotice(italian ? "Decisione non confermata. Verifica in corso." : "Decision unconfirmed. Checking request.");
    } finally {
      revision.current++;
      deciding.current = false;
      setBusy(false);
    }
  }
  return <div className="composer-approvals">
    <p role="status">{offline ? (italian ? "Verifica delle approvazioni non riuscita." : "Approval check failed.")
      : items.length ? (italian ? "In attesa di approvazione." : "Waiting for approval.")
      : notice || (italian ? "Nessuna approvazione in attesa." : "No pending approvals.")}</p>
    {items.map(item => <section key={item.id} className="notice" aria-label={italian ? "Richiesta di approvazione" : "Approval request"}>
      <strong>{assistants.find(a => a.id === item.assistantId)?.name ?? item.assistantId} — {approvalLabel(item, italian)}</strong>
      <p role="timer">{italian ? "Secondi rimanenti" : "Seconds remaining"} · {Math.max(0, Math.ceil((item.expiresAt - now) / 1000))}</p>
      <details><summary>{italian ? "Parametri dell’operazione" : "Operation parameters"}</summary><pre>{item.parameters}</pre></details>
      <div className="button-row">{(["approved","rejected","cancelled"] as const).map((outcome, i) =>
        <button key={outcome} type="button" className="button" disabled={busy || offline || now >= item.expiresAt} onClick={() => void decide(item, outcome)}>
          {(italian ? ["Approva","Rifiuta","Annulla"] : ["Approve","Reject","Cancel"])[i]}
        </button>)}</div>
    </section>)}
  </div>;
}

export function ProjectSecurity({ projectId, assistants, italian }: Props) {
  const url = "/api/projects/" + projectId;
  const [rules, setRules] = useState<ToolPermissionRule[]>([]);
  const [original, setOriginal] = useState<ToolPermissionRule[]>([]);
  const [saving,setSaving] = useState(false);
  const [defaults, setDefaults] = useState<ToolPermissionRule[]>([]);
  const [suggested,setSuggested] = useState<ToolPermissionRule[]>([]);
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState("");
  const [filter, setFilter] = useState("");
  const [events, setEvents] = useState<ExecutionEventRecord[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [page, setPage] = useState<string | null>(null);
  const fail = italian ? "Operazione non riuscita." : "Operation failed.";
  useEffect(() => {
    const c = new AbortController();
    request<{
      defaults: { rules: ToolPermissionRule[] };
      suggested:ToolPermissionRule[]; revision: number;
      overrides: { rules: ToolPermissionRule[] };
    }>(url + "/permissions", { signal: c.signal })
      .then((data) => {
        setRevision(data.revision);setSuggested(data.suggested);
        setOriginal(data.overrides.rules);
        setRules(data.overrides.rules);
        setDefaults(data.defaults.rules);
        setLoaded(true);
      })
      .catch(() => {
        if (!c.signal.aborted) setMessage(fail);
      });
    return () => c.abort();
  }, [url, fail]);
  useEffect(() => {
    const c = new AbortController();
    const query = new URLSearchParams({ limit: "20" });
    if (filter) query.set("assistant", filter);
    if (page) query.set("before", page);
    request<{ events: ExecutionEventRecord[]; next: string | null }>(
      url + "/trace?" + query,
      { signal: c.signal },
    )
      .then((data) => {
        setEvents(data.events);
        setCursor(data.next);
      })
      .catch(() => {
        if (!c.signal.aborted) setMessage(fail);
      });
    return () => c.abort();
  }, [url, filter, page, fail]);
  function edit(next: ToolPermissionRule[]) {
    setRules(next);
    setMessage("");
  }
  async function save() {
    if (!loaded || saving) return;
    setSaving(true);
    setMessage("");
    try {
      const saved = await request<{ revision: number }>(url + "/permissions", {
        headers: { "If-Match": `"${revision}"` },
        method: "PUT",
        body: JSON.stringify({ rules }),
      });
      setOriginal(rules);
      setRevision(saved.revision);
      setMessage(italian ? "Regole salvate." : "Rules saved.");
    } catch (error) {
      setMessage(error instanceof Error && error.message === "412" ? (italian ? "Le regole sono cambiate. Riapri le impostazioni." : "Rules changed. Reopen settings to review them.") : fail);
    } finally { setSaving(false); }
  }
  const decisions = italian
    ? { ask: "Chiedi", allow: "Consenti", deny: "Nega" }
    : { ask: "Ask", allow: "Allow", deny: "Deny" };
  return (
    <section className="ds-project-policy" aria-busy={saving}>
      <h3>{italian ? "Permessi degli strumenti" : "Tool permissions"}</h3>
      <p className="settings-hint">{!loaded && !message ? (italian?"Caricamento regole…":"Loading rules…") : italian ? "Le regole si applicano dopo il salvataggio, entro le autorizzazioni dell’assistente." : "Save rules to apply them within each assistant’s existing access."}</p>
      <AdvancedDisclosure title={italian ? "Regole predefinite" : "Default rules"}>
        <ul>
          {defaults.map((r) => (
            <li key={r.capability}>
              {r.capability} · {decisions[r.decision]}
            </li>
          ))}
        </ul>
      </AdvancedDisclosure>
      {suggested.length>0 && <details><summary>{italian?"Regole proposte dal template":"Template permission requests"}</summary>
        {suggested.map(r=><p key={r.capability}>{r.capability} · {decisions[r.decision]} <button type="button" disabled={saving} onClick={()=>
          edit([...rules.filter(v=>v.capability!==r.capability),r])}>{italian?"Aggiungi alla bozza":"Add to draft"}</button></p>)}
      </details>}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {rules.map((r, i) => (
          <div key={i} className="permission-row">
            <CapabilityChoice italian={italian} disabled={saving} value={r.capability}
              choices={Array.from(new Set([...defaults,...suggested].map(rule=>rule.capability)))}
              onChange={capability=>edit(rules.map((v,j)=>i===j?{...v,capability}:v))}/>
            <PermissionSelector disabled={saving} italian={italian} name={`decision-${projectId}-${i}`} value={r.decision}
              onChange={decision=>edit(rules.map((v,j)=>i===j?{...v,decision}:v))}/>
            <Button type="button" disabled={saving} onClick={()=>edit(rules.filter((_,j)=>j!==i))}>
              {italian?"Rimuovi":"Remove"}
            </Button>
          </div>
        ))}
        <div className="settings-actions">
          <SaveStatus busy={saving} dirty={JSON.stringify(original)!==JSON.stringify(rules)} italian={italian}/>
          <Button type="button" disabled={!loaded || saving || JSON.stringify(original)===JSON.stringify(rules)} onClick={()=>edit(original)}>
            {italian?"Annulla":"Cancel"}
          </Button>
          <Button type="button" disabled={!loaded || saving || rules.length>=100}
            onClick={()=>edit([...rules,{capability:"",decision:"ask"}])}>
            {italian?"Aggiungi regola":"Add rule"}
          </Button>
          <Button type="submit" appearance="primary" disabled={!loaded} aria-disabled={saving || !loaded}>
            {italian?"Salva regole":"Save rules"}
          </Button>
        </div>
      </form>
      <p role="status">{message}</p>
      <AdvancedDisclosure title={italian ? "Registro esecuzioni" : "Execution trace"}>
      <select
        aria-label={italian ? "Filtra per assistente" : "Filter by assistant"}
        value={filter}
        onChange={(e) => {
          setEvents([]);
          setCursor(null);
          setPage(null);
          setFilter(e.target.value);
        }}
      >
        <option value="">
          {italian ? "Tutto il progetto" : "Entire project"}
        </option>
        {assistants.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </select>
      <ul className="ds-trace">
        {events.map((e) => (
          <li key={e.id}>
            <time dateTime={e.created_at}>{new Date(e.created_at).toLocaleString()}</time> · <strong>{e.kind}</strong>{" "}
            {e.details.tool_key} {e.details.permission} {e.details.reason_code} {e.details.worker_exit != null && ('exit ' + e.details.worker_exit)} {e.details.backend_exit != null && ('sd-cli ' + e.details.backend_exit)}
          </li>
        ))}
      </ul>
      {cursor && (
        <button type="button" onClick={() => setPage(cursor)}>
          {italian ? "Eventi precedenti" : "Older events"}
        </button>
      )}
      {page && (
        <button type="button" onClick={() => setPage(null)}>
          {italian ? "Torna ai più recenti" : "Newest events"}
        </button>
      )}
      </AdvancedDisclosure>
    </section>
  );
}

function CapabilityChoice({italian,disabled,value,choices,onChange}:{
  italian:boolean; disabled:boolean; value:string; choices:string[]; onChange:(value:string)=>void;
}){
 const [manual,setManual]=useState(false);
 const custom=value ? !choices.includes(value) : manual;
 const label=italian?"Capacità":"Capability";
 return <div className="capability-choice">
 <label>{label}
 <Select aria-label={label} required disabled={disabled} value={custom?"__custom__":value}
 onChange={(_,data)=>{const next=data.value==="__custom__";setManual(next);onChange(next?"":data.value)}}>
 <option value="" disabled>{italian?"Seleziona capacità":"Select capability"}</option>
 {choices.map(c=><option key={c} value={c}>{c}</option>)}
 <option value="__custom__">{italian?"Altra capacità…":"Other capability…"}</option>
 </Select></label>
 {custom && <Input required disabled={disabled} aria-label={italian?"Capacità personalizzata":"Custom capability"} value={value} onChange={(_,data)=>onChange(data.value)}/>}
 </div>
}
