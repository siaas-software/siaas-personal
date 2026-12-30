"use client";
import {Button,Input,Select} from "@fluentui/react-components";
import dynamic from "next/dynamic";
import { AppShell, PageHeader, Sidebar } from "./workspace-layout";

import { SessionDetails, ResultStatus } from "./session-details";
import { chatFailureMessage } from "@/lib/chat-failure";
import { SiaasLoader } from "./siaas-loader";
import { actionRequest, type ActionSkill } from "@/lib/actions";
import { AssistantWorkbench, WorkbenchShortcuts } from "./assistant-workbench";
import { Shortcuts } from "./shortcuts";
import { SettingsLayout } from "./settings-sections";
import { AboutSettings } from "./about-settings";
import { AppVersion } from "./app-version";
import { ApprovalRequests } from "./project-security";
import { useInterfaceLanguage } from "./interface-language";
import { shortcutDisplayPrompt } from "@/lib/shortcuts";
import { WebKnowledge } from "./web-knowledge";
import { ActionsPage, ActionsModelsPage } from "./actions";
import { StructuredKnowledge } from "./structured-knowledge";
import { LocalKnowledge, LocalStoragePanel } from "./local-knowledge";

import {
  DEFAULT_PROJECT_COLOR,
  resolveProjectPalette,
  projectForeground,
} from "@/lib/project-colors";
import { AssistantMascot } from "./assistant-mascot";
import { ProjectActions } from "./project-actions";
import { ChatComposer } from "./chat-composer";
import type { ProjectTemplate } from "@/lib/templates";
import { templateCardStyle } from "@/lib/template-presentation";
import { DesktopUpdatesPanel } from "./desktop-updates";
import { QuoteDemo } from "./quote-demo";
import { agentToolLabel } from "@/lib/agent-steps";
import { ChatToolbar, ExecutionContext, ExecutionControl } from "./execution-controls";
import type { OllamaRuntime } from "@/lib/ollama";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Zap,
  AudioLines,
  BookOpenText,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Download,
  LayoutDashboard,
  FileText,
  FolderOpen,
  Layers3,
  LoaderCircle,
  MessageSquare,
  MoreHorizontal,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  needsReindex,
  MAX_FILE_BYTES,
  MODELS,
  type Assistant,
  type Project,
  type DocumentRecord,
  type Message,
  type Source,
} from "@/lib/catalog";

const ChatMarkdown = dynamic(() => import("./chat-markdown").then(module => module.ChatMarkdown));
const McpServerSettings = dynamic(() => import("./mcp-server-settings"));
const ProjectChat = dynamic(() => import("./project-chat").then(module => module.ProjectChat));
const LocalSetup = dynamic(() => import("./local-setup").then(module => module.LocalSetup));
const Overview = dynamic(() => import("./overview").then(module => module.Overview));
const AssistantForm = dynamic(() => import("./assistant-form"));
const ProjectSettingsPage = dynamic(() => import("./project-settings-page"));

type WorkspaceData = {
  desktop?: boolean;
  version?: string;
  workspace: { id: string; name: string; execution?: import("@/lib/catalog").ExecutionPreference } | null;
  projects: Project[];
  assistants: Assistant[];
  models: OllamaRuntime["models"];
  tokens: number;
  aiReady: boolean;
  runtime: OllamaRuntime;
};
type ModalKind =
  "project" | "assistant" | "text" | "template" | null;
async function api<T = unknown>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "Operation failed.");
  return data;
}
function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
}) {
  const italian = useInterfaceLanguage();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog ref={ref} className="modal" aria-label={title} onCancel={onClose}>
      <div className="modal-heading">
        <h2>{title}</h2>
        <Button appearance="subtle" icon={<X size={20}/>} onClick={onClose} aria-label={italian?"Chiudi":"Close"}/>
      </div>
      {children}
    </dialog>
  );
}
const dates = new Intl.DateTimeFormat("en-US", {
  day: "2-digit",
  month: "short",
  year: "numeric",
});

export function Workspace() {
  const italian = useInterfaceLanguage();
  const projectsHeading = useRef<HTMLHeadingElement>(null);

  const [data, setData] = useState<WorkspaceData | null>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [mode, setMode] = useState<
      | "assistants"
      | "templates"
      | "project-settings"
      | "workspace"
      | "overview"
      | "actions"
      | "actions-models"
    >("assistants"),
    [selected, setSelected] = useState<Assistant | null>(null),
    [activeProject, setActiveProject] = useState<Project | null>(null),
    [tab, setTab] = useState<"chat" | "settings" | "models" | "quote">("chat");
  const [modal, setModal] = useState<ModalKind>(null),
    [busy, setBusy] = useState(false),
    [search, setSearch] = useState(""),
    [mobileNav, setMobileNav] = useState(false);
  const [allDocs, setDocs] = useState<DocumentRecord[]>([]),
    [docsLoading, setDocsLoading] = useState(false),
    [source, setSource] = useState<{
      title: string;
      content: string;
      url?: string;
      fetched_at?: string;
    } | null>(null);
  const docs = allDocs.filter(doc => doc.assistant_id === selected?.id);
  const [templates, setTemplates] = useState<ProjectTemplate[]>([]);
  const [projectTemplateId, setProjectTemplateId] = useState("");
  const [knowledgeRevision, setKnowledgeRevision] = useState(0);
  const [removingDoc, setRemovingDoc] = useState<DocumentRecord | null>(null);
  const [deleteCopy, setDeleteCopy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const projectImportRef = useRef<HTMLInputElement>(null);
  const desktop = !!data?.desktop;
  const preview = data?.runtime.mode === "preview";
  const load = useCallback(async () => {
    try {
      const d = await api<WorkspaceData>("/api/workspace");
      setData(d);
      setTemplates(await api<ProjectTemplate[]>("/api/templates"));
      return d;
    } catch (e) {
      setError((e as Error).message);
      return null;
    }
  }, []);
  useEffect(() => {
    void load().then((d) => {
      const params = new URLSearchParams(window.location.search);
      if (d?.desktop && params.get("view") === "overview") setMode("overview");
      if (d?.desktop && params.get("view") === "actions") setMode("actions");
      if (d?.desktop && params.get("view") === "actions-models")
        setMode("actions-models");
      const id = params.get("assistant");
      const a = d?.assistants.find((a) => a.id === id);
      const projectId = a?.project_id ?? params.get("project");
      const project = d?.projects.find((p) => p.id === projectId);
      if (project) setActiveProject(project);
      if (a) {
        setSelected(a);
        setTab("chat");
      }
    });
  }, [load]);
  const docsRequest = useRef(0);
  const activeDocsOwner = useRef<string | undefined>(undefined);
  const loadDocs = useCallback(async () => {
    if (!selected || activeDocsOwner.current !== selected.id) return;
    const request = ++docsRequest.current;
    setDocsLoading(true);
    try {
      const records = await api<DocumentRecord[]>(`/api/documents?assistant=${selected.id}`);
      if (request === docsRequest.current) setDocs(records);
    } catch (e) {
      if (request === docsRequest.current) setError((e as Error).message);
    } finally {
      if (request === docsRequest.current) setDocsLoading(false);
    }
  }, [selected]);
  useEffect(() => {
    activeDocsOwner.current = selected?.id;
    setDocs([]);
    void loadDocs();
    return () => { activeDocsOwner.current = undefined; docsRequest.current++; };
  }, [loadDocs, selected?.id]);
  const webSourcesWorking = docs.some(
    (d) =>
      d.source_url &&
      d.enabled !== false &&
      (d.status === "processing" || (d.status === "queued" && !d.error)),
  );
  useEffect(() => {
    if (!desktop || !webSourcesWorking) return;
    const timer = window.setInterval(() => void loadDocs(), 3000);
    return () => window.clearInterval(timer);
  }, [desktop, webSourcesWorking, loadDocs]);
  useEffect(() => {
    if (!desktop || !activeProject?.id) return;
    let cancelled = false;
    void (async () => {
      try {
        const result = await api<{
          queued: string[];
          unavailable: number;
          errors: string[];
        }>("/api/local/knowledge", {
          method: "POST",
          body: JSON.stringify({
            action: "refresh-project",
            project_id: activeProject.id,
          }),
        });
        if (cancelled) return;
        if (result.unavailable)
          setNotice(
            `${result.unavailable} folders unavailable: check their paths in Knowledge.`,
          );
        if (result.errors.length) setError(result.errors.join(" "));
        if (result.queued.length && !result.unavailable)
          setNotice(
            `${result.queued.length} documents waiting for indexing in linked folders. Open Knowledge and select Refresh now.`,
          );
        setKnowledgeRevision((v) => v + 1);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [desktop, activeProject?.id]);
  useEffect(() => {
    if (knowledgeRevision) void loadDocs();
  }, [knowledgeRevision, loadDocs]);
  function choose(a: Assistant) {
    setSelected(a);
    setTab("chat");
    setMode("assistants");
    setError("");
    setActiveProject(
      data?.projects.find((p) => p.id === a.project_id) ?? activeProject,
    );
    window.history.replaceState(
      {},
      "",
      `/?project=${a.project_id}&assistant=${a.id}`,
    );
  }
  function home() {
    setMobileNav(false);
    setSelected(null);
    setActiveProject(null);
    setMode("assistants");
    window.history.replaceState({}, "", "/");
  }
  function projectHome() {
    if (!activeProject) return home();
    setSelected(null);
    setMode("assistants");
    window.history.replaceState({}, "", "/?project=" + activeProject.id);
  }
  function openProject(project: Project) {
    setActiveProject(project);
    setSelected(null);
    setMode("assistants");
    setMobileNav(false);
    window.history.replaceState({}, "", `/?project=${project.id}`);
  }
  async function removeProject(project: Project) {
    if (
      !window.confirm(
        `Delete “${project.name}”? Its assistants, documents and conversations will also be deleted. Saved templates will remain available.`,
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/projects/${project.id}`, { method: "DELETE" });
      if (activeProject?.id === project.id) {
        setModal(null);
        home();
        requestAnimationFrame(() => projectsHeading.current?.focus());
      }
      await load();
      setNotice("Project deleted.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function removeAssistant(assistant: Assistant) {
    if (
      !window.confirm(
        `Delete “${assistant.name}” and all its documents and conversations?`,
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/assistants/${assistant.id}`, { method: "DELETE" });
      if (selected?.id === assistant.id) {
        setDocs([]);
        setSource(null);
        projectHome();
      }
      await load();
      setNotice("Assistant deleted.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function removeTemplate(template: ProjectTemplate) {
    if (
      !window.confirm(
        `Delete template “${template.name}”? Existing projects will remain available.`,
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/templates/${encodeURIComponent(template.id)}`, {
        method: "DELETE",
      });
      setTemplates(await api<ProjectTemplate[]>("/api/templates"));
      setNotice("Template deleted.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function importTemplate(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      if (file.size > 512_000)
        throw new Error("The JSON file exceeds the 500 KB limit.");
      const raw = await file.text();
      JSON.parse(raw);
      await api("/api/templates", { method: "POST", body: raw });
      setTemplates(await api<ProjectTemplate[]>("/api/templates"));
      setNotice("Template imported. You can now use it to create a project.");
    } catch (e) {
      setError(
        e instanceof SyntaxError
          ? "The file does not contain valid JSON."
          : (e as Error).message,
      );
    } finally {
      setBusy(false);
    }
  }
  async function saveProject(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const f = new FormData(e.currentTarget);
    try {
      const project = await api<Project>("/api/projects", {
        method: "POST",
        body: JSON.stringify({
          name: f.get("name") || undefined,
          template_id: f.get("template_id") || null,
        }),
      });
      const refreshed = await load();
      const current =
        refreshed?.projects.find((p) => p.id === project.id) ?? project;
      setModal(null);
      openProject(current);
      setNotice(
        project.template_id
          ? "Project created. Web sources are registered and indexing runs locally. Choose the recommended assistant models."
          : "Project created.",
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function importIntoProject(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !activeProject) return;
    const projectId = activeProject.id;
    setBusy(true);
    setError("");
    try {
      if (file.size > 512_000)
        throw new Error("The JSON file exceeds the 500 KB limit.");
      const raw = await file.text();
      const parsed = JSON.parse(raw);
      if (
        !["siaas-project-v1", "siaas-project-v2", "siaas-project-v3"].includes(parsed?.format) ||
        !Array.isArray(parsed.project?.assistants)
      )
        throw new Error("This file is not a valid SIAAS Personal template.");
      if (
        !window.confirm(
          `Import template “${parsed.project.name}” into “${activeProject.name}”? The name, color and assistant settings will be applied.`,
        )
      )
        return;
      await api(`/api/project/import?project=${projectId}`, {
        method: "POST",
        body: raw,
      });
      const refreshed = await load();
      const project = refreshed?.projects.find((p) => p.id === projectId);
      if (project) openProject(project);
      setNotice(
        "Template imported. Web sources are registered; check their indexing status in each assistant’s Knowledge.",
      );
    } catch (e) {
      setError(
        e instanceof SyntaxError
          ? "The file does not contain valid JSON."
          : (e as Error).message,
      );
    } finally {
      setBusy(false);
    }
  }
  async function saveTemplate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!activeProject) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/projects/${activeProject.id}/template`, {
        method: "POST",
        body: JSON.stringify({
          name: new FormData(e.currentTarget).get("name"),
        }),
      });
      setTemplates(await api<ProjectTemplate[]>("/api/templates"));
      setModal(null);
      navigate("templates");
      setNotice("Template saved. You can export it as JSON from Templates.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function closeProjectSettings() {
    setMode("assistants");
    setError("");
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(".project-actions-trigger")?.focus());
  }
  async function saveProjectSettings(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!activeProject) return;
    setBusy(true);
    setError("");
    try {
      const project = await api<Project>("/api/projects/" + activeProject.id, {
        method: "PATCH",
        body: JSON.stringify({
          name: new FormData(e.currentTarget).get("name"),
          color: new FormData(e.currentTarget).get("color"),
          description: new FormData(e.currentTarget).get("description"),
        }),
      });
      setActiveProject(project);
      await load();
      closeProjectSettings();
      setNotice(italian?"Progetto salvato.":"Project saved.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function saveAssistant(
    e: React.FormEvent<HTMLFormElement>,
    edit = false,
  ) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    const f = new FormData(e.currentTarget);
    try {
      const a = await api<Assistant>(
        edit ? `/api/assistants/${selected!.id}` : "/api/assistants",
        {
          method: edit ? "PATCH" : "POST",
          body: JSON.stringify({
            ...Object.fromEntries(f),
            ...(desktop && edit ? { recall_enabled: f.has("recall_enabled") } : {}),
            ...(desktop && f.has("research")
              ? { research: JSON.parse(String(f.get("research"))) }
              : {}),
            ...(!edit ? { project_id: activeProject?.id } : {}),
            ...(edit
              ? { model_id: selected!.model_id }
              : desktop
                ? { model_id: null }
                : {}),
          }),
        },
      );
      await load();
      setSelected(a);
      setModal(null);
      if (!edit) choose(a);
      setNotice(
        edit
          ? (italian ? "Impostazioni salvate." : "Settings saved.")
          : desktop
            ? "Assistant created. Open Models to choose the recommended model."
            : "Assistant created. Add your first source.",
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function processDocument(id: string) {
    await api(`/api/documents/${id}/process`, { method: "POST" });
  }
  async function addText(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selected) return;
    setBusy(true);
    setError("");
    const f = new FormData(e.currentTarget);
    try {
      const d = await api<{ id: string }>("/api/documents", {
        method: "POST",
        body: JSON.stringify({
          assistant_id: selected.id,
          kind: "text",
          title: f.get("title"),
          text: f.get("text"),
        }),
      });
      setModal(null);
      await loadDocs();
      if (desktop || data?.aiReady) await processDocument(d.id);
      setNotice("Text added to knowledge.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      await loadDocs();
    }
  }
  async function upload(files: FileList | null) {
    if (!files?.length || !selected) return;
    setBusy(true);
    setError("");
    try {
      for (const file of Array.from(files)) {
        const kind = file.name.split(".").pop()?.toLowerCase();
        if (
          !kind ||
          !["pdf", "docx", "txt", "md", "xlsx", "csv"].includes(kind) ||
          file.size > MAX_FILE_BYTES ||
          !file.size
        )
          throw new Error(
            "Use PDF, DOCX, TXT, MD, XLSX or CSV, up to 10 MB per file.",
          );
        const d = await api<{ id: string; storage_path: string }>(
          "/api/documents",
          {
            method: "POST",
            body: JSON.stringify({
              assistant_id: selected.id,
              title: file.name.slice(0, 180),
              kind,
              byte_size: file.size,
            }),
          },
        );
        const contentType =
          kind === "pdf"
            ? "application/pdf"
            : kind === "docx"
              ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              : kind === "md"
                ? "text/markdown"
                : "text/plain";
        let importedId = d.id;
        const error = await fetch(`/api/local/files/${d.id}?discardEmptyDraft=true`, {
          method: "PUT",
          headers: { "Content-Type": contentType },
          body: file,
        }).then(async (r) => {
          const result = await r.json();
          if (r.ok) {
            importedId = result.id;
            return null;
          }
          return result.error;
        });
        if (error) {
          throw new Error(
            typeof error === "string" ? error : "Import failed. Please retry.",
          );
        }
        await loadDocs();
        if (desktop || data?.aiReady || ["xlsx", "csv"].includes(kind))
          await processDocument(importedId);
      }
      setNotice(
        desktop || data?.aiReady
          ? "Documents ready for chat."
          : "Files saved. Indexing will be available after AI setup.",
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
      await loadDocs();
    }
  }
  async function removeDoc(d: DocumentRecord) {
    if (desktop) {
      setRemovingDoc(d);
      setDeleteCopy(false);
      return;
    }
    if (window.confirm(`Remove “${d.title}” from knowledge?`))
      await confirmRemoveDoc(d, false);
  }
  async function confirmRemoveDoc(d: DocumentRecord, removeCopy: boolean) {
    setBusy(true);
    setError("");
    try {
      await api(`/api/documents/${d.id}?deleteCopy=${removeCopy}`, {
        method: "DELETE",
      });
      setRemovingDoc(null);
      setKnowledgeRevision((v) => v + 1);
      await loadDocs();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function viewDoc(d: DocumentRecord) {
    try {
      const v = await api<{ url?: string; text?: string; title: string }>(
        `/api/documents/${d.id}`,
      );
      if (v.url) window.location.assign(v.url);
      else setSource({ title: v.title, content: v.text ?? "" });
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function navigate(next: typeof mode) {
    setMode(next);
    setNotice("");
    setSelected(null);
    setMobileNav(false);
    window.history.replaceState(
      {},
      "",
      next === "overview" || next === "actions" || next === "actions-models"
        ? `/?view=${next}`
        : activeProject
          ? "/?project=" + activeProject.id
          : "/",
    );
  }
  if (!data)
    return (
      <main className="loading-page">
        <span className="wordmark">
          SIAAS Personal<span> / </span>
        </span>
        {error ? (
          <>
            <p role="alert">{error}</p>
            <a className="button" href="/">
              Reload workspace
            </a>
          </>
        ) : (
          <SiaasLoader label="Loading project…" />
        )}
      </main>
    );
  const activeAssistants = activeProject
    ? data.assistants.filter((a) => a.project_id === activeProject.id)
    : [];
  const filtered = activeAssistants.filter((a) =>
    `${a.name} ${a.description}`.toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <ExecutionContext.Provider value={!desktop || preview ? null : {
      global: data.workspace?.execution ?? "auto",
      assistants: data.assistants,
      runtime: data.runtime,
      refresh: () => void load().then(() => loadDocs()),
      configure: () => setTab("models"),
      save: async (execution, assistantId) => {
        await api("/api/workspace", { method:"PATCH", body:JSON.stringify({execution, assistantId}) });
        setData(previous => {
          if (!previous) return previous;
          if (assistantId) return {...previous, assistants:previous.assistants.map(a => a.id === assistantId ? {...a, execution} : a)};
          if (!previous.workspace || !execution) return previous;
          return {...previous,workspace:{...previous.workspace,execution}};
        });
      }
    }}>
    <AppShell italian={italian}>
      <Sidebar italian={italian} open={mobileNav} close={() => setMobileNav(false)}>
        <button aria-label="SIAAS Personal" title="SIAAS Personal" className="sidebar-logo" onClick={home}>
          <AppLogo />
        </button>
        <span className="nav-label">
          {italian ? "NAVIGAZIONE" : "NAVIGATION"}
        </span>
        <nav id="primary-links"
          aria-label={italian ? "Navigazione principale" : "Main navigation"}
        >
          {desktop && (
            <button title={italian ? "Panoramica" : "Overview"} aria-label={italian ? "Panoramica" : "Overview"}
              aria-current={mode === "overview" ? "page" : undefined}
              className={mode === "overview" ? "active" : ""}
              onClick={() => navigate("overview")}
            >
              <LayoutDashboard size={19} />
              {italian ? "Panoramica" : "Overview"}
            </button>
          )}
          <button title={italian ? "Progetti" : "Projects"}
            aria-current={
              !activeProject && mode === "assistants" ? "page" : undefined
            }
            className={mode === "assistants" || mode === "project-settings" ? "active" : ""}
            onClick={home}
          >
            <FolderOpen size={19} />
            {italian ? "Progetti" : "Projects"}{" "}
            <span className="nav-count">{data.projects.length}</span>
          </button>
          <div className="project-submenu">
            {data.projects.map((project) => (
              <button
                key={project.id}
                className={
                  activeProject?.id === project.id && mode === "assistants"
                    ? "active project-link"
                    : "project-link"
                }
                aria-current={
                  activeProject?.id === project.id && mode === "assistants"
                    ? "location"
                    : undefined
                }
                onClick={() => openProject(project)}
              >
                <span
                  className="project-dot"
                  style={{
                    backgroundColor: project.color || DEFAULT_PROJECT_COLOR,
                    border: "1px solid #b7c5bd",
                  }}
                />
                {project.name}
              </button>
            ))}
          </div>
          <button title={italian ? "Azioni" : "Actions"} aria-label={italian ? "Azioni" : "Actions"}
            className={
              mode === "actions" || mode === "actions-models" ? "active" : ""
            }
            aria-current={
              mode === "actions" || mode === "actions-models"
                ? "page"
                : undefined
            }
            onClick={() => navigate("actions")}
          >
            <Zap size={19} />
            {italian ? "Azioni" : "Actions"}
          </button>
          <button title={italian ? "Modelli di progetto" : "Templates"} aria-label={italian ? "Modelli di progetto" : "Templates"}
            className={mode === "templates" ? "active" : ""}
            aria-current={mode === "templates" ? "page" : undefined}
            onClick={() => navigate("templates")}
          >
            <FileText size={19} />
            {italian ? "Modelli di progetto" : "Templates"}
          </button>
        </nav>
        <div className="sidebar-bottom">
          <button title={italian ? "Impostazioni" : "Settings"} aria-label={italian ? "Impostazioni" : "Settings"}
            className={
              mode === "workspace"
                ? "sidebar-settings active"
                : "sidebar-settings"
            }
            aria-current={mode === "workspace" ? "page" : undefined}
            onClick={() => navigate("workspace")}
          >
            <Settings2 size={19} />
            {italian ? "Impostazioni" : "Settings"}
          </button>
          <AppVersion version={data.version} />
        </div>
      </Sidebar>
      <div className="main-shell">
        <header className="topbar">
          <button
            className="icon-button mobile-menu"
            onClick={() => setMobileNav(!mobileNav)}
            aria-controls="workspace-navigation"
            aria-expanded={mobileNav}
            aria-label={
              italian
                ? mobileNav
                  ? "Chiudi navigazione"
                  : "Apri navigazione"
                : mobileNav
                  ? "Close navigation"
                  : "Open navigation"
            }
          >
            <MoreHorizontal />
          </button>
          <span className="breadcrumb">
            {mode === "templates" ||
            mode === "workspace" ||
            mode === "overview" ||
            mode === "actions" ||
            mode === "actions-models"
              ? "SIAAS Personal"
              : (activeProject?.name ?? "Projects")}
            <ChevronRight size={14} />
            <strong>
              {mode === "actions-models"
                ? "Actions / Models"
                : mode === "actions"
                  ? "Actions"
                  : mode === "overview"
                    ? "Overview"
                    : mode === "templates"
                      ? "Templates"
                      : mode === "workspace"
                        ? italian
                          ? "Impostazioni"
                          : "Settings"
                        : mode === "project-settings"
                          ? italian
                            ? "Impostazioni progetto"
                            : "Project settings"
                          : (selected?.name ??
                            (activeProject ? "Assistants" : "All projects"))}
            </strong>
          </span>
          <span className="private-badge">
            <ShieldCheck size={14} />{" "}
            {desktop
              ? italian
                ? "Dati sul tuo PC"
                : "Data on your PC"
              : "Private access"}
          </span>
        </header>
        <main
          id="workspace-main"
          tabIndex={-1}
          className={`main-content ${activeProject && mode === "assistants" ? (selected ? "assistant-page" : "project-detail") : mode === "workspace" || mode === "project-settings" ? "global-page" : ""}`}
          style={
            activeProject && mode === "assistants" && !selected
              ? ({
                  backgroundColor: resolveProjectPalette(activeProject.color)
                    .background,
                  "--project-foreground": projectForeground(
                    activeProject.color || DEFAULT_PROJECT_COLOR,
                  ),
                } as React.CSSProperties)
              : undefined
          }
        >
          {error && (
            <div className="notice error" role="alert">
              {error}
              <button
                className="icon-button"
                onClick={() => setError("")}
                aria-label="Dismiss error"
              >
                <X size={16} />
              </button>
            </div>
          )}
          {notice && (
            <div className="notice success" role="status">
              {notice}
              <button
                className="icon-button"
                onClick={() => setNotice("")}
                aria-label="Dismiss message"
              >
                <X size={16} />
              </button>
            </div>
          )}
          {data.workspace &&
            activeProject &&
            mode === "assistants" &&
            !selected &&
            !data.runtime.connected && (
              <div className="notice">
                <Cpu size={18} />
                <span>{data.runtime.message}</span>
                {!preview && (
                  <button
                    className="button compact"
                    disabled={busy}
                    onClick={() => void load().then(() => loadDocs())}
                  >
                    Check Ollama
                  </button>
                )}
              </div>
            )}
          {mode === "project-settings" && activeProject ? (
            <ProjectSettingsPage
              key={activeProject.id}
              project={activeProject}
              assistants={activeAssistants}
              italian={italian}
              busy={busy}
              onSave={saveProjectSettings}
              onClose={closeProjectSettings}
              onRemove={() => void removeProject(activeProject)}
            />
          ) : mode === "actions-models" ? (
            <ActionsModelsPage onBack={() => navigate("actions")} />
          ) : mode === "actions" ? (
            <ActionsPage onModels={() => navigate("actions-models")} />
          ) : mode === "overview" && desktop ? (
            <Overview
              onAssistant={(id) => {
                const assistant = data.assistants.find((a) => a.id === id);
                if (assistant) choose(assistant);
                else setError("Assistant is no longer available.");
              }}
              onProject={(id) => {
                const project = data.projects.find((p) => p.id === id);
                if (project) openProject(project);
                else setError("Project is no longer available.");
              }}
            />
          ) : !activeProject && mode === "assistants" ? (
            <section>
              <div className="page-heading">
                <div>
                  <span className="eyebrow">{italian?"I TUOI SPAZI DI LAVORO":"YOUR WORKSPACES"}</span>
                  <h1 ref={projectsHeading} tabIndex={-1}>
                    {italian?"I tuoi progetti":"Your projects"}<span className="title-dot">.</span>
                  </h1>
                  <p>
                    {italian?"Ogni progetto riunisce assistenti e conoscenze per la tua attività.":"Each project brings together assistants and knowledge for your role or activity."}
                  </p>
                </div>
                <button
                  className="button primary"
                  onClick={() => {
                    setProjectTemplateId("");
                    setModal("project");
                  }}
                >
                  <Plus size={18} />
                  {italian?"Nuovo progetto":"New project"}
                </button>
              </div>
              <div className="assistant-grid">
                {data.projects.map((project) => {
                  const assistants = data.assistants.filter(
                    (a) => a.project_id === project.id,
                  );
                  const color = project.color || DEFAULT_PROJECT_COLOR;
                  return (
                    <article
                      className="project-card"
                      key={project.id}
                      style={{
                        backgroundColor:
                          resolveProjectPalette(color).background,
                        color: projectForeground(color),
                      }}
                    >
                      <div className="project-card-top">
                        <small>
                          {italian ? "PROGETTO PERSONALE" : "PERSONAL PROJECT"}
                        </small>
                      </div>
                      <h3>
                        <button
                          className="project-card-open"
                          onClick={() => openProject(project)}
                          aria-label={
                            italian
                              ? `Apri progetto ${project.name}`
                              : `Open project ${project.name}`
                          }
                        >
                          {project.name}
                        </button>
                      </h3>
                      {project.description && <p>{project.description}</p>}
                      <div className="project-card-meta">
                        <span>
                          {italian ? "ASSISTENTI" : "ASSISTANTS"}
                          <b>{assistants.length}</b>
                        </span>
                      </div>
                      <button
                        className="button compact resource-delete"
                        disabled={busy}
                        onClick={() => void removeProject(project)}
                        aria-label={`Delete project ${project.name}`}
                      >
                        <Trash2 size={16} />
                        Delete project
                      </button>
                    </article>
                  );
                })}
                <button
                  className="new-card"
                  onClick={() => {
                    setProjectTemplateId("");
                    setModal("project");
                  }}
                >
                  <Plus size={24} />
                  <strong>{italian?"Nuovo progetto":"New project"}</strong>
                  <span>{italian?"Inizia da zero o usa un modello":"Start fresh or use a template"}</span>
                </button>
              </div>
            </section>
          ) : (
            <>
              {mode === "assistants" && activeProject && !selected && (
                <>
                  <div className="page-heading">
                    <div>
                      <span className="eyebrow">
                        YOUR ROLE, YOUR ASSISTANTS
                      </span>
                      <div className="project-title-row">
                        <h1>
                          {activeProject.name}
                          <span className="title-dot">.</span>
                        </h1>
                        <ProjectActions
                          disabled={busy}
                          canImport={activeAssistants.length === 0}
                          onExport={() => {
                            setError("");
                            setModal("template");
                          }}
                          onImport={() => projectImportRef.current?.click()}
                          onConfigure={() => {
                            setError("");
                            setNotice("");
                            setMode("project-settings");
                          }}
                        />
                      </div>
                      <p>
                        {italian?"Crea assistenti specializzati per la tua attività.":"Create assistants specialized in the tasks of your role or activity."}
                      </p>
                    </div>
                    <button
                      className="button primary"
                      onClick={() => setModal("assistant")}
                    >
                      <Plus size={18} />
                      {italian?"Nuovo assistente":"New assistant"}
                    </button>
                  </div>
                  <ProjectChat
                    key={activeProject.id}
                    project={activeProject}
                    desktop={desktop}
                    assistants={activeAssistants}
                    onSaved={(next) => {
                      setActiveProject(next);
                      void load();
                    }}
                  />
                  <div className="stats-row">
                    <div>
                      <span>Assistants</span>
                      <strong>
                        {activeAssistants.length.toString().padStart(2, "0")}
                      </strong>
                      <Layers3 />
                    </div>
                    <div>
                      <span>Available models</span>
                      <strong>
                        {data.models
                          .filter((m) => m.available)
                          .length.toString()
                          .padStart(2, "0")}
                        <small> / {data.models.length}</small>
                      </strong>
                      <Cpu />
                    </div>
                    <div>
                      <span>Tokens this month</span>
                      <strong>{data.tokens.toLocaleString("en-US")}</strong>
                      <AudioLines />
                    </div>
                  </div>
                  {!data.aiReady && (
                    <div className="notice">
                      <Sparkles size={18} />
                      <span>
                        {preview
                          ? "Create assistants and organize knowledge. Personal runs AI locally on your computer."
                          : "Local chat, calculations and keyword search are available. Configure Ollama for text generation and semantic search."}
                      </span>
                    </div>
                  )}
                  <div className="section-toolbar">
                    <h2>
                      All assistants <span>{activeAssistants.length}</span>
                    </h2>
                    <label className="search-field">
                      <Search size={16} />
                      <input
                        aria-label="Search assistants"
                        placeholder="Search for an assistant"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                      />
                    </label>
                  </div>
                  {activeAssistants.length === 0 ? (
                    <div className="empty-hero">
                      <div className="empty-icon">
                        <AssistantMascot size={56} />
                      </div>
                      <h2>Your first assistant starts here.</h2>
                      <p>
                        Choose a model, add your documents
                        <br />e inizia una conversation.
                      </p>
                      <button
                        className="button primary"
                        onClick={() => setModal("assistant")}
                      >
                        <Plus size={18} />
                        Create your first assistant
                      </button>
                      <div className="empty-steps">
                        <span>
                          <b>01</b> Configure
                        </span>
                        <span>
                          <b>02</b> Add sources
                        </span>
                        <span>
                          <b>03</b> Chat
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="assistant-grid">
                      {filtered.map((a, i) => (
                        <article className="resource-card" key={a.id}>
                          <button
                            className="assistant-card"
                            onClick={() => choose(a)}
                          >
                            <div className="card-top">
                              <div className={`assistant-icon tint-${i % 3}`}>
                                <AssistantMascot size={44} />
                              </div>
                              <ChevronRight size={19} />
                            </div>
                            <h3>{a.name}</h3>
                            <p>
                              {a.description ||
                                "Add sources and configure this assistant."}
                            </p>
                            <div className="card-bottom">
                              <span className="model-tag">
                                <Cpu size={13} />
                                {MODELS.find((m) => m.id === a.model_id)
                                  ?.name ??
                                  a.model_id ??
                                  "Choose a model"}
                              </span>
                              <span>
                                {dates.format(new Date(a.created_at))}
                              </span>
                            </div>
                          </button>
                          <button
                            className="button compact resource-delete"
                            disabled={busy}
                            onClick={() => void removeAssistant(a)}
                            aria-label={`Delete assistant ${a.name}`}
                          >
                            <Trash2 size={16} />
                            Delete assistant
                          </button>
                        </article>
                      ))}
                      {!filtered.length && (
                        <p className="muted">
                          {italian?"Nessun assistente corrisponde alla ricerca.":"No assistants match your search."}
                        </p>
                      )}
                      <button
                        className="new-card"
                        onClick={() => setModal("assistant")}
                      >
                        <Plus size={24} />
                        <strong>{italian?"Nuovo assistente":"New assistant"}</strong>
                        <span>{italian?"Una nuova base di conoscenza":"A new knowledge base"}</span>
                      </button>
                    </div>
                  )}
                </>
              )}
              {mode === "templates" && (
                <>
                  <div className="page-heading">
                    <div>
                      <span className="eyebrow">{italian?"CONFIGURAZIONI RIUTILIZZABILI":"REUSABLE CONFIGURATIONS"}</span>
                      <h1>
                        {italian?"Modelli di progetto":"Templates"}<span className="title-dot">.</span>
                      </h1>
                      <p>{italian?"Crea un progetto con assistenti preconfigurati.":"Create a project with preconfigured assistants."}</p>
                    </div>
                  </div>
                  <div className="button-row">
                    <label className="button">
                      <Upload size={16} />
                      Import JSON template
                      <input
                        type="file"
                        accept="application/json,.json"
                        hidden
                        disabled={busy}
                        onChange={(e) => void importTemplate(e)}
                      />
                    </label>
                  </div>
                  {!templates.length && (
                    <p className="muted">
                      No templates yet. Import a JSON file or save a project as
                      a template.
                    </p>
                  )}
                  <div className="assistant-grid">
                    {templates.map((template) => (
                      <article
                        className="panel model-card project-template-card"
                        key={template.id}
                        style={templateCardStyle(template)}
                      >
                        <span className="eyebrow">PROJECT TEMPLATE</span>
                        <h2>{template.name}</h2>
                        <p>{template.description}</p>
                        <p className="muted">
                          {template.assistants.length} preconfigured assistants.
                          Choose models and add your documents.
                        </p>
                        <button
                          className="button"
                          onClick={() => {
                            setProjectTemplateId(template.id);
                            setModal("project");
                          }}
                        >
                          Use template
                        </button>
                        <div className="button-row">
                          <a
                            className="button compact"
                            href={`/api/templates/${encodeURIComponent(template.id)}`}
                          >
                            Export JSON
                          </a>
                          <button
                            className="button compact resource-delete"
                            disabled={busy}
                            onClick={() => void removeTemplate(template)}
                            aria-label={`Delete template ${template.name}`}
                          >
                            <Trash2 size={16} />
                            Delete
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                </>
              )}
              {mode === "workspace" && (
                <>
                  <PageHeader title={italian ? "Impostazioni" : "Settings"} />
                  {desktop ? (
                    <SettingsLayout
                      italian={italian}
                      sections={[
                        {
                          id: "about",
                          label: italian ? "Informazioni" : "About",
                          content: <AboutSettings version={data?.version} />,
                        },
                        {
                          id: "ollama",
                          label: "Ollama",
                          content: <section className="panel settings-panel"><h2>Ollama</h2><ExecutionControl /></section>,
                        },
                        {
                          id: "mcp-server",
                          label: italian ? "Server MCP" : "MCP Server",
                          activeOnly: true,
                          content: <McpServerSettings italian={italian} projects={data.projects} assistants={data.assistants} />,
                        },
                        {
                          id: "storage",
                          label: italian ? "Archivio locale" : "Local storage",
                          content: <LocalStoragePanel />,
                        },
                        {
                          id: "updates",
                          label: italian ? "Aggiornamenti" : "Updates",
                          content: <DesktopUpdatesPanel />,
                        },
                      ]}
                    />
                  ) : (
                    <section className="panel settings-panel">
                      <h2>Local workspace</h2>
                      <p>Your workspace is stored on this device.</p>
                    </section>
                  )}
                </>
              )}
              {selected && mode === "assistants" && (
                <>
                  <PageHeader
                    title={selected.name}
                    icon={<AssistantMascot size={36} />}
                  >
                    <button className="back-link" onClick={projectHome}>
                      <ChevronLeft size={16} />
                      {italian ? "Tutti gli assistenti" : "All assistants"}
                    </button>
                    <button
                      className="icon-button danger"
                      disabled={busy}
                      title={
                        italian ? "Elimina assistente" : "Delete assistant"
                      }
                      onClick={() => void removeAssistant(selected)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </PageHeader>
                  <div
                    className="tabs"
                    role="tablist"
                    aria-label={
                      italian ? "Sezioni assistente" : "Assistant sections"
                    }
                    onKeyDown={(event) => {
                      if (
                        !["ArrowLeft", "ArrowRight", "Home", "End"].includes(
                          event.key,
                        )
                      )
                        return;
                      const buttons = Array.from(
                        event.currentTarget.querySelectorAll<HTMLButtonElement>(
                          '[role="tab"]',
                        ),
                      );
                      const current = buttons.indexOf(
                        event.target as HTMLButtonElement,
                      );
                      const next =
                        event.key === "Home"
                          ? 0
                          : event.key === "End"
                            ? buttons.length - 1
                            : (current +
                                (event.key === "ArrowLeft" ? -1 : 1) +
                                buttons.length) %
                              buttons.length;
                      event.preventDefault();
                      buttons[next].focus();
                      buttons[next].click();
                    }}
                  >
                    <button
                      role="tab"
                      tabIndex={tab === "chat" ? 0 : -1}
                      aria-selected={tab === "chat"}
                      onClick={() => setTab("chat")}
                    >
                      <MessageSquare size={17} />
                      Chat
                    </button>
                    <button
                      role="tab"
                      tabIndex={tab === "settings" ? 0 : -1}
                      aria-selected={tab === "settings"}
                      onClick={() => setTab("settings")}
                    >
                      <SlidersHorizontal size={17} />
                      {italian ? "Configurazione" : "Configuration"}
                    </button>
                    <button
                      role="tab"
                      tabIndex={tab === "models" ? 0 : -1}
                      aria-selected={tab === "models"}
                      onClick={() => setTab("models")}
                    >
                      <Cpu size={17} />
                      {italian ? "Modelli" : "Models"}
                    </button>
                    {!desktop && (
                      <button
                        role="tab"
                        tabIndex={tab === "quote" ? 0 : -1}
                        aria-selected={tab === "quote"}
                        onClick={() => setTab("quote")}
                      >
                        <Layers3 size={17} />
                        External provider
                      </button>
                    )}
                  </div>
                  {!desktop && tab === "quote" && (
                    <QuoteDemo key={selected.id} />
                  )}
                  {tab === "settings" && (
                    <AssistantForm
                      key={selected.id}
                      showModel={false}
                      initial={selected}
                      onEdit={() => {
                        setNotice("");
                        setError("");
                      }}
                      preview={preview}
                      busy={busy}
                      onSubmit={(e) => void saveAssistant(e, true)}
                    />
                  )}
                  {tab === "models" && (
                    <div
                      className="assistant-models"
                      aria-label={italian ? "Modelli" : "Models"}
                    >
                      <LocalSetup
                        key={selected.id}
                        runtime={data.runtime}
                        model={selected.model_id}
                        refresh={load}
                        onModel={async (id) => {
                          const a = await api<Assistant>(
                            `/api/assistants/${selected.id}`,
                            {
                              method: "PATCH",
                              body: JSON.stringify({
                                ...selected,
                                model_id: id,
                              }),
                            },
                          );
                          setSelected(a);
                          await load();
                          setNotice(
                            id
                              ? italian
                                ? "Modello assegnato."
                                : "Model selected for this assistant."
                              : italian
                                ? "Modalità senza modello."
                                : "Software-only mode.",
                          );
                        }}
                      />
                      <button
                        className="button compact"
                        onClick={() => setTab("chat")}
                      >
                        {italian
                          ? "Torna a fonti e chat"
                          : "Back to knowledge and chat"}
                      </button>
                    </div>
                  )}
                  {tab === "chat" && (
                    <AssistantWorkbench
                      key={selected.id}
                      italian={italian}
                      desktop={desktop}
                      documents={docs}
                      openDocument={(d) => void viewDoc(d)}
                      changeUse={async (targets, enabled) => {
                        await api("/api/local/knowledge", {
                          method: "PATCH",
                          body: JSON.stringify({
                            assistant_id: selected.id,
                            targets,
                            enabled,
                          }),
                        });
                        await loadDocs();
                        setKnowledgeRevision((n) => n + 1);
                      }}
                      structured={(documentId, active) => (
                        <StructuredKnowledge
                          active={active}
                          documentId={documentId}
                          key={selected.id + documentId}
                          assistantId={selected.id}
                          revision={
                            knowledgeRevision +
                            docs.reduce(
                              (n, d) => n + (d.status === "ready" ? 1 : 0),
                              0,
                            )
                          }
                        />
                      )}
                      knowledge={(inspect, inspectFolder, useControl) => (
                        <section
                          className="knowledge-panel"
                          aria-label={italian ? "Conoscenza" : "Knowledge"}
                        >
                          {desktop && (
                            <WebKnowledge
                              key={`web-${selected.id}`}
                              assistantId={selected.id}
                              docs={docs.filter((d) => d.source_url)}
                              onChanged={loadDocs}
                              onView={inspect}
                              onRemove={(d) => {
                                setRemovingDoc(d);
                                setDeleteCopy(false);
                              }}
                            />
                          )}
                          <div className="section-toolbar">
                            <div>
                              <h2>
                                {italian ? "Gestione file" : "File management"}{" "}
                                <span className="muted small">
                                  {docs.filter((d) => !d.source_url).length}
                                </span>
                              </h2>
                            </div>
                            <div className="button-row">
                              <button
                                className="button"
                                disabled={busy}
                                onClick={() => setModal("text")}
                              >
                                <FileText size={16} />
                                {italian ? "Aggiungi testo" : "Add text"}
                              </button>
                              <button
                                className="button primary"
                                disabled={busy}
                                onClick={() => fileRef.current?.click()}
                              >
                                <FolderOpen size={16} />
                                {italian ? "Importa file" : "Import files"}
                              </button>
                            </div>
                          </div>
                          <input
                            hidden
                            ref={fileRef}
                            type="file"
                            accept=".pdf,.docx,.txt,.md,.xlsx,.csv"
                            multiple
                            onChange={(e) => void upload(e.target.files)}
                          />
                          <p
                            className="field-help"
                            role={busy ? "status" : undefined}
                          >
                            {busy
                              ? italian
                                ? "Salvataggio e indicizzazione…"
                                : "Saving and indexing…"
                              : "PDF, DOCX, TXT, Markdown, XLSX, CSV · max 10 MB"}
                          </p>
                          {docsLoading && !docs.length ? (
                            <SiaasLoader label="Loading sources…" compact />
                          ) : (
                            <div className="document-list">
                              {docs
                                .filter((d) => !d.source_url)
                                .map((d) => (
                                  <article className="document-row" key={d.id}>
                                    <div className="document-info">
                                      <button onClick={() => inspect(d)}>
                                        {d.title}
                                      </button>
                                      <span>
                                        {d.kind.toUpperCase()} ·{" "}
                                        {needsReindex(
                                          d,
                                          data.runtime.embeddingProfile,
                                        )
                                          ? italian
                                            ? "Da reindicizzare"
                                            : "Reindex needed"
                                          : {
                                              queued: italian
                                                ? "In coda"
                                                : "Queued",
                                              processing: italian
                                                ? "Elaborazione"
                                                : "Processing",
                                              ready: italian
                                                ? "Pronto"
                                                : "Ready",
                                              error: italian
                                                ? "Errore"
                                                : "Error",
                                            }[d.status]}
                                        {d.enabled === false &&
                                          (italian
                                            ? " · Escluso"
                                            : " · Excluded")}
                                      </span>
                                      {d.error && (
                                        <small className="error">
                                          {d.error}
                                        </small>
                                      )}
                                    </div>
                                    {desktop &&
                                      useControl(
                                        { kind: "document", id: d.id },
                                        d.title,
                                        (d.chat_preference ?? d.enabled) !==
                                          false,
                                      )}
                                    <div className="source-operations">
                                      {(needsReindex(
                                        d,
                                        data.runtime.embeddingProfile,
                                      ) ||
                                        d.status === "queued" ||
                                        d.status === "error" ||
                                        (d.status === "processing" &&
                                          d.lease_until &&
                                          new Date(d.lease_until) <
                                            new Date())) && (
                                        <button
                                          className="button compact"
                                          disabled={
                                            busy ||
                                            (!desktop &&
                                              !data.aiReady &&
                                              !["xlsx", "csv"].includes(d.kind))
                                          }
                                          onClick={async () => {
                                            setBusy(true);
                                            setError("");
                                            try {
                                              await processDocument(d.id);
                                            } catch (e) {
                                              setError((e as Error).message);
                                            } finally {
                                              setBusy(false);
                                              await loadDocs();
                                            }
                                          }}
                                        >
                                          {needsReindex(
                                            d,
                                            data.runtime.embeddingProfile,
                                          )
                                            ? "Reindex"
                                            : italian
                                              ? "Configura assistente"
                                              : "Set up assistant"}
                                        </button>
                                      )}
                                      <button
                                        className="icon-button danger"
                                        aria-label={`${italian ? "Elimina" : "Delete"} ${d.title}`}
                                        disabled={busy}
                                        onClick={() => void removeDoc(d)}
                                      >
                                        <Trash2 size={17} />
                                      </button>
                                    </div>
                                  </article>
                                ))}
                              {!docs.some((d) => !d.source_url) && (
                                <div className="inline-empty">
                                  <FolderOpen size={25} />
                                  <span>
                                    {italian
                                      ? "Importa un documento o aggiungi testo."
                                      : "Import a document or add text."}
                                  </span>
                                </div>
                              )}
                            </div>
                          )}
                          {desktop && (
                            <LocalKnowledge
                              onInspect={inspectFolder}
                              useControl={useControl}
                              key={selected.id}
                              assistantId={selected.id}
                              revision={knowledgeRevision}
                              onChanged={loadDocs}
                            />
                          )}
                          {desktop && !data.runtime.embeddingReady && (
                            <button
                              className="button compact"
                              onClick={() => setTab("models")}
                            >
                              {italian
                                ? "Configura il modello per i documenti"
                                : "Set up the document model"}
                            </button>
                          )}
                        </section>
                      )}
                    >
                      <section className="workbench-chat" aria-label="Chat">
                        <Chat
                          peers={activeAssistants}
                          key={selected.id}
                          assistant={selected}
                          desktop={desktop}
                          preview={preview}
                          ready={
                            !preview &&
                            (desktop ||
                              data.models.some(
                                (m) =>
                                  m.id === selected.model_id && m.available,
                              ))
                          }
                          onSource={(s) =>
                            setSource({
                              title: s.title,
                              content: s.content,
                              url: s.url,
                              fetched_at: s.fetched_at,
                            })
                          }
                          onError={setError}
                        />
                      </section>
                    </AssistantWorkbench>
                  )}
                </>
              )}
            </>
          )}
        </main>
        <footer className="app-footer">
          <span>SIAAS Personal</span>
          <span>Your knowledge stays yours.</span>
        </footer>
      </div>
      <input
        ref={projectImportRef}
        type="file"
        accept="application/json,.json"
        hidden
        aria-label="Import template into project"
        onChange={(e) => void importIntoProject(e)}
      />
      {modal === "project" && (
        <Modal title={italian?"Nuovo progetto":"New project"} onClose={() => setModal(null)}>
          <form className="modal-form" onSubmit={saveProject}>
            <label>
              {italian?"Nome progetto":"Project name"}
              <Input
                name="name"
                maxLength={100}
                placeholder={italian?"Es. Lavoro, studio, eventi":"e.g. My work, Study, Event 2027"}
              />
            </label>
            <label>
              Template
              <Select
                name="template_id"
                value={projectTemplateId}
                onChange={(e) => setProjectTemplateId(e.target.value)}
              >
                <option value="">{italian?"Progetto vuoto":"Empty project"}</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} · {t.assistants.length} assistants
                  </option>
                ))}
              </Select>
            </label>
            {templates
              .filter((t) => t.id === projectTemplateId)
              .map((template) => (
                <section
                  key={template.id}
                  className="panel project-template-card"
                  aria-label="Template preview"
                  style={templateCardStyle(template)}
                >
                  <strong>{template.name}</strong>
                  <p>{template.description}</p>
                  <p className="muted">
                    {template.assistants.length} preconfigured assistants
                  </p>
                </section>
              ))}
            <p className="field-help">
              {italian?"Nomi, descrizioni e istruzioni sono già configurati. Puoi scegliere i modelli consigliati e aggiungere documenti locali.":"Assistant names, descriptions and instructions are preconfigured. Choose the recommended models and add local documents as needed."}
            </p>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div className="modal-actions">
              <Button
                type="button"
                className="button"
                onClick={() => setModal(null)}
              >
                {italian?"Annulla":"Cancel"}
              </Button>
              <Button type="submit" appearance="primary" className="button primary" disabled={busy}>
                {italian?"Crea progetto":"Create project"}
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {removingDoc && (
        <Modal
          title={italian?"Rimuovi fonte":"Remove source"}
          onClose={() => {
            if (!busy) setRemovingDoc(null);
          }}
        >
          <p>Remove “{removingDoc.title}” and its index from this assistant?</p>
          {removingDoc.source_id ? (
            <p>
              The original file stays in its folder. This document will be
              excluded from future folder refreshes.
            </p>
          ) : removingDoc.storage_path ? (
            <>
              <label className="folder-checkbox">
                <input
                  type="checkbox"
                  checked={deleteCopy}
                  onChange={(e) => setDeleteCopy(e.target.checked)}
                />
                Also delete the local copy managed by SIAAS Personal
              </label>
              <p className="muted small">
                If unchecked, the copy stays in the data folder. The original
                file is unchanged.
              </p>
            </>
          ) : null}
          <div className="button-row">
            <button
              className="button"
              disabled={busy}
              onClick={() => setRemovingDoc(null)}
            >
              Cancel
            </button>
            <button
              className="button primary"
              disabled={busy}
              onClick={() => void confirmRemoveDoc(removingDoc, deleteCopy)}
            >
              {italian?"Rimuovi fonte":"Remove source"}
            </button>
          </div>
        </Modal>
      )}
      {modal === "template" && activeProject && (
        <Modal
          title="Export as template"
          onClose={() => !busy && setModal(null)}
        >
          <form onSubmit={saveTemplate}>
            <label>
              Template name
              <input
                name="name"
                defaultValue={activeProject.name}
                required
                maxLength={100}
                autoFocus
              />
            </label>
            <p className="field-help">
              Added to Templates with assistant settings and public web URLs.
              Local files, folders, indexed content and conversations stay on
              this PC.
            </p>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <div className="modal-actions">
              <button
                type="button"
                className="button"
                disabled={busy}
                onClick={() => setModal(null)}
              >
                Cancel
              </button>
              <button className="button primary" disabled={busy}>
                Save to Templates
              </button>
            </div>
          </form>
        </Modal>
      )}
      {modal === "assistant" && (
        <Modal title={italian?"Nuovo assistente":"New assistant"} onClose={() => !busy && setModal(null)}>
          <p className="muted">
            {italian?"Assegna un nome e scegli come deve rispondere.":"Name your assistant and choose how it should respond."}
          </p>
          <AssistantForm
            showModel={!desktop}
            preview={preview}
            busy={busy}
            onSubmit={(e) => void saveAssistant(e)}
          />
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </Modal>
      )}
      {modal === "text" && (
        <Modal
          title="Add a text source"
          onClose={() => !busy && setModal(null)}
        >
          <form onSubmit={addText}>
            <label>
              Title
              <input
                name="title"
                required
                maxLength={180}
                placeholder="Es. Procedura assistenza clienti"
                autoFocus
              />
            </label>
            <label>
              Content
              <textarea
                name="text"
                required
                maxLength={150000}
                rows={11}
                placeholder="Paste information for the assistant to reference…"
              />
            </label>
            <button className="button primary full" disabled={busy}>
              {busy ? "Saving…" : "Add to knowledge"}
            </button>
          </form>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </Modal>
      )}
      {source && (
        <Modal title={source.title} onClose={() => setSource(null)}>
          {source.url && (
            <p>
              <a href={source.url} target="_blank" rel="noopener noreferrer">
                Open web source
              </a>
              {source.fetched_at && (
                <>
                  {" "}
                  · Consultata il{" "}
                  {new Date(source.fetched_at).toLocaleString("en-US")}
                </>
              )}
            </p>
          )}
          <div className="source-content">{source.content}</div>
        </Modal>
      )}
    </AppShell>
    </ExecutionContext.Provider>
  );
}
function AppLogo() {
  return (
    <span className="app-logo" aria-label="SIAAS Personal">
      <svg viewBox="0 0 120 92" aria-hidden="true">
        <path
          className="app-logo-hand"
          d="M12 62 C31 43 43 43 59 54 C70 61 80 62 91 53"
        />
        <path className="app-logo-hand" d="M52 73 C68 80 82 77 108 53" />
        <path
          className="app-logo-spark"
          d="M61 5 C64 18 69 23 82 26 C69 29 64 34 61 47 C58 34 53 29 40 26 C53 23 58 18 61 5Z"
        />
        <path
          className="app-logo-spark"
          d="M91 20 C93 27 96 30 103 32 C96 34 93 37 91 44 C89 37 86 34 79 32 C86 30 89 27 91 20Z"
        />
      </svg>
      <b>SIAAS Personal</b>
    </span>
  );
}
function Chat({
  assistant,
  peers,
  desktop = false,
  preview = false,
  ready,
  onSource,
  onError,
}: {
  assistant: Assistant;
  peers: Assistant[];
  desktop?: boolean;
  preview?: boolean;
  ready: boolean;
  onSource: (s: Source) => void;
  onError: (e: string) => void;
}) {
  const italian = useInterfaceLanguage();
  const [conversations, setConversations] = useState<
      { id: string; title: string }[]
    >([]),
    [conversation, setConversation] = useState<string | null>(null),
    [messages, setMessages] = useState<Message[]>([]),
    [input, setInput] = useState(""),
    [streaming, setStreaming] = useState(false),
    [loading, setLoading] = useState(false);
  const [details,setDetails] = useState(false);
  const [earlier, setEarlier] = useState<string | null>(null);
  const [pastPage, setPastPage] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const mounted = useRef(true);
  const chatAbort = useRef<AbortController | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      chatAbort.current?.abort();
    };
  }, []);
  const refresh = useCallback(async () => {
    const c = await api<{ id: string; title: string }[]>(
      `/api/conversations?assistant=${assistant.id}`,
    );
    setConversations(c);
  }, [assistant.id]);
  const open = useCallback(
    async (id: string, before?: string) => {
      setLoading(true);
      try {
        const d = await api<{
          before: string | null;
          conversation: { assistant_id: string };
          messages: Message[];
        }>(`/api/conversations/${id}?page=recent${before ? "&before="+before : ""}`);
        if (d.conversation.assistant_id !== assistant.id)
          throw new Error(
            "This conversation does not belong to this assistant.",
          );
        setConversation(id);
        setEarlier(d.before);
        setPastPage(!!before);
        setMessages(d.messages);
        window.history.replaceState(
          {},
          "",
          `/?project=${assistant.project_id}&assistant=${assistant.id}&conversation=${id}`,
        );
      } catch (e) {
        onError((e as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [assistant.id, onError],
  );
  useEffect(() => {
    void refresh().catch((e) => onError(e.message));
    const id = new URLSearchParams(window.location.search).get("conversation");
    if (id) void open(id);
  }, [refresh, open, onError]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages]);
  const sending = useRef(false);
  async function send(
    e?: React.FormEvent,
    prompt?: string,
    action?: ActionSkill,
  ) {
    e?.preventDefault();
    const question = action
      ? actionRequest(action, input)
      : (prompt ?? input).trim();
    if (!question || sending.current || !ready || loading) return;
    sending.current = true;
    if (!prompt) setInput("");
    setStreaming(true);
    onError("");
    let id = conversation;
    const localId = crypto.randomUUID();
    let responseId = "";
    let dispatched = false;
    const controller = new AbortController();
    chatAbort.current = controller;
    try {
      if (!id) {
        const c = await api<{ id: string }>("/api/conversations", {
          method: "POST",
          body: JSON.stringify({ assistant_id: assistant.id }),
        });
        id = c.id;
        setConversation(id);
        window.history.replaceState(
          {},
          "",
          `/?project=${assistant.project_id}&assistant=${assistant.id}&conversation=${id}`,
        );
      }
      setPastPage(false);
      setMessages((prev) => [
        ...(pastPage ? [] : prev),
        {
          id: crypto.randomUUID(),
          role: "user",
          content: question,
          ...(action ? { action_id: action.id, action_name: action.name } : {}),
          status: "complete",
          sources: [],
        },
        {
          id: localId,
          role: "assistant",
          content: "",
          status: "pending",
          outcome: "running",
          sources: [],
        },
      ]);
      dispatched = true;
      const response = await fetch("/api/chat", {
        signal: controller.signal,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          request_id: localId,
          recall: assistant.recall_enabled === true && !action,
          conversation_id: id,
          question,
          ...(action ? { action_id: action.id } : {}),
          language: document.documentElement.lang.startsWith("it")
            ? "it"
            : "en",
        }),
      });
      responseId = response.headers.get("X-Siaas-Response-Id") ?? "";
      if (!response.ok) {
        dispatched = false;
        const d = await response.json();
        throw new Error(d.error ?? "Chat unavailable.");
      }
      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let pending = "";
      let doneEvent = false;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        pending += decoder.decode(value, { stream: true });
        const lines = pending.split("\n");
        pending = lines.pop() ?? "";
        for (const line of lines) {
          if (!line) continue;
          const event = JSON.parse(line);
          if (event.type === "start" || event.type === "error") responseId = event.id ?? responseId;
          if (event.type === "error") throw new Error(event.error);
          if (event.type === "done") { doneEvent = true; continue; }
          setMessages((prev) =>
            prev.map((m) =>
              m.id !== localId
                ? m
                : {
                    ...m,
                    ...(event.type === "start"
                      ? { agent_mode: event.agent_mode, execution_path: event.execution_path }
                      : {}),
                    ...(event.type === "steps"
                      ? { agent_steps: event.steps }
                      : {}),
                    ...(event.type === "research"
                      ? {
                          research_warnings: event.warnings,
                          research_missing: event.missing,
                        }
                      : {}),
                    ...(event.type === "activity"
                      ? { agent_activity: event.text }
                      : {}),
                    ...(event.type === "delta"
                      ? { content: m.content + event.text }
                      : {}),
                    ...(event.type === "sources"
                      ? { sources: event.sources }
                      : {}),
                  },
            ),
          );
        }
      }
      if (!doneEvent)
        throw new Error(
          "Connection interrupted. Reopen the conversation to retrieve the saved response.",
        );
      if (mounted.current) {
        await open(id);
        await refresh();
      }
    } catch (e) {
      if (!mounted.current) return;
      // Neither a transport error nor the last streamed text proves an outcome.
      if (id && dispatched) {
        const saved = await api<{messages:Message[],before:string|null}>(`/api/conversations/${id}?page=recent`).catch(()=>null);
        const reply = saved?.messages.find(m=>m.id===responseId);
        if (saved && reply) {
          setEarlier(saved.before);
          if (controller.signal.aborted && reply.outcome === "running") reply.outcome = "cancelling";
          setMessages(saved.messages);
          return;
        }
      }
      const error = (e as Error).message || chatFailureMessage(e,italian);
      setMessages(prev=>prev.map(m=>m.id!==localId ? m : {
        ...m, status:"error", outcome:dispatched ? "uncertain" : "failed", error,
      }));
      if (!dispatched) {
        if (!id) onError(error);
        if (!prompt) setInput(question);
      }
    } finally {
      sending.current = false;
      chatAbort.current = null;
      setStreaming(false);
    }
  }
  return (
    <div className="chat-layout">
      <div className="session-bar">
      <details className="history-panel">
        <summary>{italian?"Conversazioni":"Conversations"}</summary>
        <div className="section-toolbar">
          <h3>{italian?"Conversazioni":"Conversations"}</h3>
          <button
            className="icon-button"
            aria-label={italian?"Nuova conversazione":"New conversation"}
            disabled={streaming}
            onClick={() => {
              setConversation(null);
              setPastPage(false);setEarlier(null);
              setMessages([]);
              window.history.replaceState(
                {},
                "",
                `/?project=${assistant.project_id}&assistant=${assistant.id}`,
              );
            }}
          >
            <Plus size={18} />
          </button>
        </div>
        {conversations.map((c) => (
          <button
            className={`history-item ${c.id === conversation ? "active" : ""}`}
            disabled={streaming || loading}
            key={c.id}
            onClick={() => void open(c.id)}
          >
            <MessageSquare size={15} />
            <span>{c.title}</span>
          </button>
        ))}
        {!conversations.length && (
          <p className="muted small">{italian?"Le conversazioni sono salvate qui.":"Your conversations are saved here."}</p>
        )}
      </details>
      {conversation && earlier && <Button appearance="subtle" disabled={loading||streaming}
        onClick={()=>void open(conversation, earlier)}>{italian?"Messaggi precedenti":"Earlier messages"}</Button>}
      {conversation && pastPage && <Button appearance="subtle" disabled={loading||streaming}
        onClick={()=>void open(conversation)}>{italian?"Ultimi messaggi":"Latest messages"}</Button>}
      {desktop && conversation && <Button appearance="subtle" disabled={streaming||loading} onClick={()=>setDetails(true)}
        icon={<ShieldCheck size={17}/>}>{italian?"Memoria e privacy":"Memory and privacy"}</Button>}
      </div>
      {desktop && details && conversation && <Modal title={italian?"Memoria e privacy":"Memory and privacy"} onClose={()=>setDetails(false)}>
        <SessionDetails key={conversation} it={italian} assistant={assistant} peers={peers} session={conversation}
          onDelete={()=>{
            setDetails(false);setConversation(null);setMessages([]);setEarlier(null);setPastPage(false);
            setConversations(list=>list.filter(c=>c.id!==conversation));
            window.history.replaceState({}, "", `/?project=${assistant.project_id}&assistant=${assistant.id}`);
          }}/>
      </Modal>}
      <section className="chat-panel">
        <div
          className="chat-messages"
          tabIndex={0}
          role="log"
          aria-label={italian?"Messaggi":"Messages"}
          aria-live="polite"
          aria-busy={streaming || loading}
        >
          {loading ? (
            <SiaasLoader label={italian?"Caricamento conversazione…":"Loading conversation…"} compact />
          ) : messages.length ? (
            messages.map((m) => (
              <article key={m.id} className={`message ${m.role}`}>
                <span className="message-label">
                  {m.role === "user" ? (italian?"Tu":"You") : assistant.name}
                  {m.action_name ? ` · Action: ${m.action_name}` : ""}
                </span>
                {m.role === "assistant" && <ResultStatus row={m} it={italian} project={assistant.project_id}
                  assistant={assistant.id} session={conversation} trace={m.chat_trace_id}/>}
                {conversation && !streaming && m.role === "assistant" && (m.outcome==="cancelling" || m.outcome==="running") &&
                  <button className="button compact" onClick={()=>void open(conversation)}>{italian?"Aggiorna stato":"Refresh status"}</button>}
                {m.memory_usage && <div className="session-usage">
                  {m.memory_usage.partial && <span>{italian?"Contesto parziale":"Partial context"}</span>}
                  {m.memory_usage.recalled !== undefined && <span>
                    {italian?"Estratti non verificati":"Unverified excerpts"} · {m.memory_usage.recalled}
                    {!!m.memory_usage.shared && (italian?" · condivisi ":" · shared ")+m.memory_usage.shared}
                    {m.memory_usage.incomplete && (italian?" · ricerca parziale":" · partial search")}
                  </span>}
                </div>}
                <div className="message-text">
                  {m.role === "user" ? (m.unavailable ? (italian ? "Contenuto non disponibile." : "Content unavailable.") : shortcutDisplayPrompt(m.content)) :
                    m.content && m.content !== m.error && (m.outcome==="failed" || m.outcome==="uncertain" || m.outcome==="partial") ?
                      <details><summary>{italian?"Testo non verificato":"Unverified text"}</summary>{m.content}</details> :
                    m.content && m.content !== m.error ?
                      <ChatMarkdown content={m.content} attachmentOwner={m.execution_path==="media" || (m.execution_path==="native-action" && m.action_id==="builtin:media")?assistant.id:undefined}/> :
                    m.outcome==="running" ? <span className="thinking">
                      <SiaasLoader iconOnly size={16} label={italian?"Preparazione risposta…":"Preparing response…"}/>
                      {m.agent_activity || (italian?"Preparazione risposta…":"Preparing response…")}
                    </span> : null}
                </div>
                {m.agent_mode && m.outcome === "running" && m.content && m.agent_activity && (
                  <p className="muted small" role="status">{m.agent_activity}</p>
                )}
                {!!m.agent_steps?.length && (
                  <details className="agent-steps">
                    <summary>
                      {italian?"Attività agente":"Agent activity"}
                      {m.agent_steps.some((step) => step.status === "error")
                        ? (italian?" · con errori":" · with errors")
                        : ""}
                    </summary>
                    <ol>
                      {m.agent_steps.map((step, index) => (
                        <li key={index}>
                          <strong>{agentToolLabel(step.tool, italian)}</strong>{" "}
                          · {step.status === "error" ? (italian?"Errore":"Error") : (italian?"Risposta ricevuta":"Response received")}
                          {(step.tool !== "create_report" || m.outcome==="completed") && <span>{step.detail}</span>}
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
                {!!m.artifacts?.length && conversation && (
                  <div className="sources" aria-label={italian?"Report verificati":"Verified reports"}>
                    {m.artifacts.map((artifact) => (
                      <a
                        key={artifact.id}
                        className="button compact"
                        href={`/api/local/reports/${encodeURIComponent(artifact.id)}?conversation=${encodeURIComponent(conversation)}`}
                      >
                        <Download size={15} /> {artifact.title} · Markdown
                      </a>
                    ))}
                  </div>
                )}
                {m.role === "assistant" && m.outcome === "completed" && !m.uncertain && (
                  <p className="generation-evidence">
                    {m.execution_path === "model-planned"
                      ? italian ? "Calcolo verificato · interpretazione del modello locale" : "Verified calculation · local model interpretation"
                      : m.execution_path?.startsWith("model")
                        ? m.model_id
                        : (italian?"Risposta locale · senza modello":"Local response · no model used")}
                    {!!(m.input_tokens || m.output_tokens) && (italian
                      ? ` · ${m.input_tokens ?? 0} token in ingresso / ${m.output_tokens ?? 0} in uscita`
                      : ` · ${m.input_tokens ?? 0} input tokens / ${m.output_tokens ?? 0} output tokens`)}
                  </p>
                )}
                {!!m.research_warnings?.length && (
                  <div className="notice" role="status">
                    {m.research_warnings.map((warning, i) => (
                      <p key={i}>{warning}</p>
                    ))}
                  </div>
                )}
                {!!m.research_missing?.length && (
                  <details className="research-missing">
                    <summary>{italian?"Informazioni da verificare":"Information to verify"}</summary>
                    <ul>
                      {m.research_missing.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </details>
                )}
                {m.sources?.length > 0 && (
                  <div className="sources">
                    <span>{italian?"Fonti recuperate":"Retrieved sources"}</span>
                    {m.sources.map((s, i) => (
                      <button key={s.id} onClick={() => onSource(s)}>
                        <BookOpenText size={13} />[{i + 1}] {s.title}
                        {s.url ? " · Web" : (italian?" · Documento":" · Document")}
                      </button>
                    ))}
                  </div>
                )}
              </article>
            ))
          ) : (
            <div className="chat-empty">
              <div className="empty-icon">
                <Sparkles size={30} />
              </div>
              <h2>{italian?"Come posso aiutarti?":"How can I help?"}</h2>
              <p>
                {preview
                  ? "Online chat · Coming soon. You can already add sources and view the estimate."
                  : ready
                    ? (italian?"Fai una domanda o scegli una scorciatoia.":"Ask a question or choose a shortcut.")
                    : "Start Ollama and install the selected model to begin."}
              </p>
            </div>
          )}
          <div ref={endRef} />
        </div>
        {desktop && !preview && conversation && (
          <ApprovalRequests key={conversation} projectId={assistant.project_id} assistants={[assistant]}
            italian={italian} assistantId={assistant.id} conversation={conversation} />
        )}
        <ChatComposer
          id="question"
          label={italian?"La tua domanda":"Your question"}
          value={input}
          onChange={setInput}
          onSubmit={send}
          busy={streaming}
          disabled={!ready || loading}
          placeholder={italian?"Scrivi un messaggio…":"Type a message…"}
          busyLabel={italian?"Preparazione risposta…":"Preparing response…"}
          cancelLabel={italian ? "Annulla" : "Cancel"}
          onCancel={() => {
            setMessages(prev=>prev.map(m=>m.status==="pending" ? {...m,outcome:"cancelling"} : m));
            chatAbort.current?.abort();
          }}
        />
        <ChatToolbar assistants={[assistant]} />
        <p className="chat-disclaimer">
          {italian?"L’assistente può sbagliare. Verifica le risposte.":"The assistant can make mistakes. Please verify its responses."}
        </p>
      </section>
      <WorkbenchShortcuts><Shortcuts
        disabled={!ready || streaming || loading}
        onSend={(prompt) => void send(undefined, prompt)}
        onAction={(action) => void send(undefined, undefined, action)}
      /></WorkbenchShortcuts>
    </div>
  );
}
