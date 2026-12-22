import { motion } from "framer-motion";
import { useShallow } from "zustand/react/shallow";
import { internal, projectFile, startDrag } from "../../features/studio/transfers";
import { FileActions } from "../studio/DeleteFile";
import { useChats } from "../../features/chat/chatStore";
import { Lock, LockOpen } from "lucide-react";
import { ProjectTerminal } from "./ProjectTerminal";
import { Images, BookOpen, ChevronDown, ChevronRight, ChevronUp, File, Folder, Gamepad2, GitBranch, Globe, Hash, Monitor, Play, Settings, Smartphone, Square, Terminal, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLibrary, projectName } from "../../features/library/libraryStore";
import { useGodot } from "../../features/godot/godotStore";
import { useGit } from "../../features/git/gitStore";
import { useDiscord } from "../../features/discord/discord";
import { SECTIONS, SECTION_LABEL, SCOPE_LABEL, type SectionScope } from "../../features/sections/sections";
import { useStudio } from "../../features/studio/studio";
import { useSettings } from "../../stores/settingsStore";
import { docKey, useUi, type BottomTab, type CenterDoc } from "../../stores/uiStore";
import { fs, type FsEntry } from "../../services/workspace";
import { toast } from "../../stores/toastStore";
import { windowDragProps } from "../../hooks/useWindowDrag";
import { useSplit } from "../../hooks/useResize";
import { isMac, isTauri } from "../../lib/platform";
import { cn } from "../../lib/cn";
import { windowControlsPad } from "../layout/WindowControls";
import { LogoMark } from "../ui/Logo";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { GodotPanel } from "../right/GodotPanel";
import { WebPanel } from "../right/WebPanel";
import { SectionView } from "../sections/SectionView";
import { DiscordView } from "../discord/DiscordView";
import { GitPanel } from "../git/GitPanel";
import { AssistantDock } from "../chat/AssistantDock";
import { Dock, DockTabs, ToolButton } from "./Dock";
import { FileViewer } from "./FileViewer";
import { useAssets } from "../../features/studio/assets";
import { AssetBrowser, importDropped } from "../studio/AssetBrowser";
import { discordTarget } from "../../features/studio/discordDrop";
import { DiscordSetup } from "../discord/DiscordSetup";
import { Menu } from "../ui/Menu";
import { UsageChip } from "./UsageChip";
import { Command, LibraryBig, MoreHorizontal, ShieldCheck, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { modKey } from "../../lib/platform";
import { useRemote } from "../../features/remote/remote";

/** Vertical splitter between docks. The sized panel is the previous sibling when dir is 1, otherwise the next. */
function VSplit({ size, min, max, dir, onCommit }: { size: number; min: number; max: number; dir: 1 | -1; onCommit: (n: number) => void }) {
  const down = useSplit("x", size, min, max, dir, onCommit);
  return <div role="separator" aria-orientation="vertical" onPointerDown={down} className="group relative w-1.5 shrink-0 cursor-col-resize"><span className="absolute inset-y-3 left-1/2 w-px -translate-x-1/2 rounded bg-transparent transition-colors group-hover:bg-accent/70" /></div>;
}

/** Horizontal splitter above the bottom dock. The sized panel is the next sibling. */
function HSplit({ size, min, max, onCommit }: { size: number; min: number; max: number; onCommit: (n: number) => void }) {
  const down = useSplit("y", size, min, max, -1, onCommit);
  return <div role="separator" aria-orientation="horizontal" onPointerDown={down} className="group relative h-1.5 shrink-0 cursor-row-resize"><span className="absolute inset-x-3 top-1/2 h-px -translate-y-1/2 rounded bg-transparent transition-colors group-hover:bg-accent/70" /></div>;
}

function StudioToggle({ on, label, title, disabled, onChange }: { on: boolean; label: string; title: string; disabled?: boolean; onChange: (next: boolean) => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      title={title}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={cn(
        "flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[12px] font-medium transition-colors disabled:opacity-35",
        on ? "text-fg" : "text-muted hover:text-fg-2",
      )}
    >
      <span aria-hidden className={cn("relative h-[18px] w-8 shrink-0 overflow-hidden rounded-full transition-colors duration-200", on ? "bg-accent" : "bg-white/10")}>
        <span className={cn("absolute top-[2px] left-[2px] size-[14px] rounded-full transition-transform duration-200", on ? "translate-x-[14px] bg-[#101400]" : "translate-x-0 bg-[#8d8d8d]")} />
      </span>
      {label}
    </button>
  );
}

function Toolbar({ path }: { path: string }) {
  const g = useGodot(useShallow(({ mode, status, hotReload, detached, reload, setMode, setHotReload, setDetached, stop }) => ({ mode, status, hotReload, detached, reload, setMode, setHotReload, setDetached, stop })));
  const thread = useUi((s) => s.activeThread[path]);
  const editable = useChats((s) => !!thread && !!s.allowDesign[thread]);
  const leftOpen = useUi((s) => s.leftOpen);
  const playing = g.status === "running" || g.status === "exporting";
  return (
    <header {...windowDragProps} style={windowControlsPad} className="flex h-12 shrink-0 items-center gap-1 px-2.5">
      {!leftOpen && (
        <button title={`Mostrar barra lateral (${modKey}B)`} onClick={() => useUi.getState().set({ leftOpen: true })} className="mr-1 grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg"><PanelLeftOpen size={16} /></button>
      )}
      <LogoMark size={16} />
      <div className="ml-1.5 flex min-w-0 flex-col leading-tight">
        <span className="max-w-60 truncate text-[13px] font-semibold tracking-tight">{projectName(path)}</span>
        <span className="font-mono text-[9.5px] uppercase tracking-[0.14em] text-faint">Lemon Studio · Godot</span>
      </div>

      <div className="flex-1" />
      <div className="flex items-center gap-1 rounded-xl bg-bg-2/80 p-1 backdrop-blur">
        <ToolButton icon={<Play size={14} fill="currentColor" />} label="Jugar" tone="play" active={playing} onClick={() => void g.reload()} disabled={g.status === "exporting"} />
        <ToolButton icon={<Square size={12} fill="currentColor" />} tone="stop" label="Detener" onClick={g.stop} disabled={g.status === "idle"} />
        <div className="mx-0.5 h-4 w-px bg-line" />
        <ToolButton icon={<Globe size={13} />} label="Web" active={g.mode === "web"} onClick={() => g.setMode("web")} />
        <ToolButton icon={<Monitor size={13} />} label="Nativo" active={g.mode !== "web"} disabled={!isTauri} onClick={() => g.setMode("native")} />
        <StudioToggle on={g.hotReload} label="Hot reload" title="Aplica los cambios en el juego en marcha, sin reiniciar Godot" onChange={g.setHotReload} />
        <StudioToggle on={g.detached} label="Ventana aparte" title="El juego se abre en su propia ventana, para moverlo a otra pantalla" disabled={!isTauri} onChange={g.setDetached} />
      </div>
      <div className="flex-1" />

      <RemoteButton />
      <Menu
        label="Más opciones"
        trigger={<MoreHorizontal size={16} />}
        items={[
          { icon: <Command size={14} />, label: "Paleta de comandos", hint: `${modKey}K`, onSelect: () => useUi.setState({ paletteOpen: true }) },
          ...(thread ? [{
            icon: editable ? <LockOpen size={14} /> : <Lock size={14} />,
            label: editable ? "Diseño editable · Volver a proteger" : "Diseño protegido · Permitir un mensaje",
            onSelect: () => useChats.getState().setAllowDesign(thread, !editable),
          }] : []),
          { icon: <Smartphone size={14} />, label: "Control desde el móvil", onSelect: () => useRemote.getState().open() },
          { icon: <ShieldCheck size={14} />, label: "Agente del proyecto", onSelect: () => useUi.setState({ agentConfigOpen: true }) },
          { icon: <LibraryBig size={14} />, label: "Volver a la biblioteca", onSelect: () => useLibrary.getState().close() },
          { icon: <Settings size={14} />, label: "Ajustes", hint: `${modKey},`, onSelect: () => useUi.getState().setSettingsOpen(true) },
        ]}
      />
    </header>
  );
}

function RemoteButton() {
  const on = useRemote((s) => s.session !== null);
  return (
    <button
      title="Control desde el móvil"
      aria-label="Control desde el móvil"
      onClick={() => useRemote.getState().open()}
      className="relative grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg"
    >
      <Smartphone size={16} />
      {on && <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-accent" />}
    </button>
  );
}

function FileNode({ path, entry, depth }: { path: string; entry: FsEntry; depth: number }) {
  const [open, setOpen] = useState(false);
  const [kids, setKids] = useState<FsEntry[]>();
  const active = useUi((s) => s.activeDoc === `file:${entry.path}`);
  const tick = useStudio((s) => s.tick);
  useEffect(() => {
    if (!open || !entry.dir) return;
    let current = true;
    void fs.list({ game: path, studio: null }, entry.path).then((list) => { if (current) setKids(list); }, () => { if (current) setKids([]); });
    return () => { current = false; };
  }, [open, path, entry.dir, entry.path, tick]);
  const toggle = () => {
    if (!entry.dir) return useUi.getState().openDoc({ kind: "file", path: entry.path });
    setOpen(!open);
  };
  const row = (
      <button draggable={!entry.dir} onDragStart={(e) => !entry.dir && startDrag(e, projectFile(path, entry))}
        onClick={toggle} title={entry.path} style={{ paddingLeft: 8 + depth * 12 }} className={cn("flex w-full items-center gap-1.5 py-[3px] pr-2 text-left text-[12.5px]", active ? "bg-accent/15 text-fg" : "text-fg-2 hover:bg-surface-2")}>
        {entry.dir ? (open ? <ChevronDown size={12} className="text-faint" /> : <ChevronRight size={12} className="text-faint" />) : <span className="w-3" />}
        {entry.dir ? <Folder size={13} className="text-accent/80" /> : <File size={13} className="text-muted" />}
        <span className="truncate">{entry.name}</span>
      </button>
  );
  return (
    <>
      {entry.dir ? row : <FileActions root={path} path={entry.path}>{row}</FileActions>}
      {open && kids?.map((k) => <FileNode key={k.path} path={path} entry={k} depth={depth + 1} />)}
    </>
  );
}

function ProjectDock({ path }: { path: string }) {
  const [files, setFiles] = useState<FsEntry[]>([]);
  const studio = useSettings((s) => s.studioPath);
  const tick = useStudio((s) => s.tick);
  const openDoc = useUi((s) => s.openDoc);
  const active = useUi((s) => s.activeDoc);
  useEffect(() => { void fs.list({ game: path, studio: null }, "").then(setFiles, () => setFiles([])); }, [path, tick]);
  const item = (d: CenterDoc, icon: React.ReactNode, label: string) => (
    <button key={docKey(d)} {...(d.kind === "assets" ? discordTarget(path) : {})} onClick={() => openDoc(d)} className={cn("flex w-full items-center gap-2 px-3 py-[5px] text-left text-[12.5px]", active === docKey(d) ? "bg-accent/15 text-fg" : "text-fg-2 hover:bg-surface-2")}>
      {icon}
      {label}
    </button>
  );
  const group = (scope: SectionScope) => (
    <div className="py-1">
      <div className="term-heading px-3 py-1.5">Secciones · {SCOPE_LABEL[scope]}</div>
      {SECTIONS.map((id) => item({ kind: "section", scope, id }, <BookOpen size={13} className="text-muted" />, SECTION_LABEL[id]))}
    </div>
  );
  return (
    <div data-resize-hold className="absolute inset-0 overflow-y-auto py-1">
      {item({ kind: "game" }, <Gamepad2 size={13} className="text-accent" />, "Viewport del juego")}
      {item({ kind: "assets" }, <Images size={13} className="text-accent" />, "Assets y animaciones")}
      {studio ? (
        <>
          {group("game")}
          {group("global")}
        </>
      ) : null}
      <div className="term-heading px-3 pb-1.5 pt-3">Archivos</div>
      {files.map((f) => <FileNode key={f.path} path={path} entry={f} depth={0} />)}
    </div>
  );
}

function DetachedFill({ path }: { path: string }) {
  const fill = useUi((s) => s.detachedFill);
  const set = useUi((s) => s.set);
  const tab = (id: "dock" | "chat", label: string) => (
    <button onClick={() => set({ detachedFill: id })} className={cn("h-7 rounded-md px-2.5", fill === id ? "bg-surface-2 text-fg" : "text-muted hover:text-fg")}>{label}</button>
  );
  return (
    <div className="absolute inset-0 flex flex-col">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line-soft px-2 text-[12px]">
        <span className="px-1.5 text-muted">Juego en otra ventana</span>
        {tab("dock", "Paneles")}
        {tab("chat", "Chat")}
        <div className="flex-1" />
        <button onClick={() => useGodot.getState().setDetached(false)} className="h-7 rounded-md px-2.5 text-fg-2 hover:bg-surface-2">Volver a incrustar</button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        {fill === "chat" ? <AssistantDock path={path} /> : <BottomDock path={path} embedded />}
      </div>
    </div>
  );
}

function CenterDock() {
  const { docs, activeDoc, setActiveDoc, closeDoc } = useUi();
  const detached = useGodot((s) => s.detached);
  const path = useLibrary((s) => s.current);
  const doc = docs.find((d) => docKey(d) === activeDoc) ?? docs[0]!;
  const label = (d: CenterDoc) => (d.kind === "game" ? "Juego" : d.kind === "assets" ? "Assets" : d.kind === "file" ? d.path.split("/").pop()! : `${SECTION_LABEL[d.id]} · ${SCOPE_LABEL[d.scope]}`);
  return (
    <section className="panel flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="panel-header no-scrollbar flex h-9 shrink-0 items-center gap-1 overflow-x-auto px-1.5">
        {docs.map((d) => {
          const k = docKey(d);
          return (
            <div key={k} {...(d.kind === "assets" && path ? discordTarget(path) : {})} className={cn("group relative flex h-7 shrink-0 items-center gap-1.5 rounded-md pl-2.5 pr-1 text-[12px] transition-colors", k === activeDoc ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface hover:text-fg-2")}>
              {k === activeDoc && <span className="absolute inset-x-2.5 -bottom-[5px] h-px bg-accent shadow-[0_0_8px_var(--color-accent)]" />}
              <button onClick={() => setActiveDoc(k)} className="flex items-center gap-1.5">
                {d.kind === "game" ? <Gamepad2 size={13} /> : d.kind === "assets" ? <Images size={13} /> : d.kind === "file" ? <File size={13} /> : <BookOpen size={13} />}
                {label(d)}
              </button>
              {d.kind !== "game" ? (
                <button onClick={() => closeDoc(k)} title="Cerrar" className="rounded p-0.5 opacity-0 hover:bg-surface-2 group-hover:opacity-100"><X size={11} /></button>
              ) : <span className="w-1" />}
            </div>
          );
        })}
      </header>
      <div className="relative min-h-0 flex-1">
        {/* The game stays mounted while in the editor so the native window never has to be rebuilt. */}
        <div className={cn("absolute inset-0", (doc.kind !== "game" || detached) && "invisible pointer-events-none")}><GodotPanel root={path} /></div>
        {doc.kind === "game" && detached && path ? <DetachedFill path={path} /> : doc.kind === "game" ? null : doc.kind === "assets" ? (path && <AssetBrowser root={path} />) : doc.kind === "file" ? (path && <FileViewer key={doc.path} root={path} file={doc.path} />) : <div data-resize-hold className="absolute inset-0 overflow-auto"><SectionView key={docKey(doc)} scope={doc.scope} id={doc.id} /></div>}
      </div>
    </section>
  );
}

function ConsoleView() {
  const log = useGodot((s) => s.log);
  const lines = log.map((l) => l.trimEnd()).filter(Boolean);
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => { if (ref.current) ref.current.scrollTop = ref.current.scrollHeight; }, [log]);
  return (
    <div className="absolute inset-0 flex flex-col">
      <div className="flex h-7 shrink-0 items-center gap-2 border-b border-line-soft px-3 text-[11px] text-muted">
        <span>{lines.length} mensajes</span>
        <div className="flex-1" />
        <button onClick={() => useGodot.setState({ log: [] })} disabled={!lines.length} className="rounded px-1.5 py-0.5 hover:bg-surface-2 hover:text-fg disabled:opacity-40">Limpiar</button>
      </div>
      <pre ref={ref} data-resize-hold className="selectable m-0 min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words px-3 py-1 font-mono text-[12px] leading-5 text-fg-2">
        {lines.length ? lines.join("\n") : "La salida de Godot aparecerá aquí al pulsar Jugar."}
      </pre>
    </div>
  );
}

function DiscordDock() {
  const { connected, channels, guildId, loadChannels } = useDiscord();
  const channel = useUi((s) => s.discordChannel);
  const set = useUi((s) => s.set);
  useEffect(() => { if (connected && guildId && !channels.length) void loadChannels(); }, [connected, guildId, channels.length, loadChannels]);
  if (!connected || !guildId) return <DiscordSetup />;
  const current = channels.find((c) => c.id === channel) ?? channels[0];
  return (
    <div className="absolute inset-0 flex">
      <div className="w-44 shrink-0 overflow-y-auto border-r border-line py-1">
        {channels.map((c) => (
          <button key={c.id} onClick={() => set({ discordChannel: c.id })} className={cn("flex w-full items-center gap-1.5 px-2.5 py-1 text-left text-[12.5px]", c.id === current?.id ? "bg-accent/15 text-fg" : "text-muted hover:bg-surface-2 hover:text-fg-2")}>
            <Hash size={12} />
            <span className="truncate">{c.name}</span>
          </button>
        ))}
      </div>
      <div className="relative min-w-0 flex-1">{current && <DiscordView key={current.id} channelId={current.id} compact />}</div>
    </div>
  );
}

function revealDiscord(e: React.DragEvent) {
  if (!internal(e) && !e.dataTransfer.types.includes("Files")) return;
  e.preventDefault();
  const ui = useUi.getState();
  if (!ui.bottomOpen || ui.bottomTab !== "discord") ui.set({ bottomOpen: true, bottomTab: "discord" });
}

function BottomDock({ path, embedded = false }: { path: string; embedded?: boolean }) {
  const tab = useUi((s) => s.bottomTab);
  const set = useUi((s) => s.set);
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (tab === "terminal") setStarted(true);
  }, [tab]);
  const tabs: { id: BottomTab; label: string; icon: React.ReactNode; onDragEnter?: React.DragEventHandler }[] = [
    { id: "consola", label: "Consola", icon: <Terminal size={12} /> },
    { id: "terminal", label: "Terminal", icon: <Terminal size={12} /> },
    { id: "discord", label: "Discord", onDragEnter: revealDiscord, icon: <Hash size={12} /> },
    { id: "web", label: "Web", icon: <Globe size={12} /> },
    { id: "git", label: "Git", icon: <GitBranch size={12} /> },
  ];
  return (
    <section className="panel flex min-h-0 flex-1 flex-col">
      <header onClick={() => { if (!embedded) set({ bottomOpen: false }); }} title={embedded ? undefined : "Ocultar panel"} className="panel-header flex h-9 shrink-0 cursor-default items-stretch px-1">
        <div onClick={(e) => e.stopPropagation()}>
          <DockTabs tabs={tabs} value={tab} onChange={(bottomTab) => {
            if (!embedded && bottomTab === tab) set({ bottomOpen: false });
            else set({ bottomTab });
          }} />
        </div>
        <div className="flex-1" />
        {!embedded && <button type="button" onClick={() => set({ bottomOpen: false })} title="Ocultar panel" className="cursor-default px-2 text-muted hover:text-fg"><ChevronDown size={14} /></button>}
      </header>
      <div className="relative min-h-0 flex-1">
        <ErrorBoundary label="Panel inferior">
          {started && <ProjectTerminal path={path} visible={tab === "terminal"} />}
          {tab === "consola" && <ConsoleView />}
          {tab === "discord" && <DiscordDock />}
          {tab === "web" && <WebPanel root={path} />}
          {tab === "git" && <div data-resize-hold className="absolute inset-0 overflow-auto"><GitPanel path={path} full /></div>}
        </ErrorBoundary>
      </div>
    </section>
  );
}

function StatusBar({ path }: { path: string }) {
  const g = useGodot(useShallow(({ mode, status, reload, setMode, stop }) => ({ mode, status, reload, setMode, stop })));
  const status = useGit((s) => s.byPath[path]);
  const STATUS = { idle: "Off", exporting: "Cargando", running: "Live", error: "Error" } as const;
  return (
    <footer className="flex h-7 shrink-0 items-center gap-3 px-4 font-mono text-[10.5px] tracking-wide text-muted">
      <button onClick={() => useUi.setState({ paletteOpen: true })} className="flex items-center gap-1 rounded px-1.5 text-faint hover:bg-surface-2 hover:text-fg-2" title="Paleta de comandos"><kbd>{modKey}K</kbd></button>
      <UsageChip />
      <span className="hidden max-w-[40%] truncate text-faint lg:block" title={path}>{projectName(path)}</span>
      <div className="flex-1" />
      {status && <span className="flex items-center gap-1"><GitBranch size={10} />{status.branch}{status.files.length ? ` · ${status.files.length}` : ""}</span>}
      <span className={cn("flex items-center gap-1.5", g.status === "running" && "text-success", g.status === "error" && "text-error")}>
        <span className={cn("h-1.5 w-1.5 rounded-full bg-current", g.status === "running" && "animate-pulse")} /> {STATUS[g.status]} · {g.mode === "web" ? "Web" : g.mode === "integrated" ? "Integrado" : "Ventana"}
      </span>
    </footer>
  );
}

/** Engine-style editor: toolbar, Project dock (left), Viewport (center), assistant (right), tabs (bottom). */
export function EditorView({ path }: { path: string }) {
  const { leftWidth, rightWidth, bottomHeight, bottomOpen, leftOpen, viewportMax, detachedFill, activeDoc, set } = useUi();
  const detached = useGodot((s) => s.detached);
  const centerTakes = detached && activeDoc === "game" && !viewportMax;
  const centerTakesChat = centerTakes && detachedFill === "chat";
  const centerTakesBottom = centerTakes && detachedFill === "dock";
  // ⌘B / Ctrl+B toggles the Project sidebar.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b" && !(e.target as HTMLElement).closest?.("input, textarea")) {
        e.preventDefault();
        useUi.getState().set({ leftOpen: !useUi.getState().leftOpen });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => { void useGodot.getState().open(path); }, [path]);
  const [shelfClosed, setShelfClosed] = useState(!bottomOpen);
  useEffect(() => { if (bottomOpen) setShelfClosed(false); }, [bottomOpen]);
  const hasFiles = (e: { dataTransfer: DataTransfer }) => Array.from(e.dataTransfer.types).includes("Files");
  return (
    <div
      className="app-canvas flex h-full flex-col"
      onDragOver={(e) => { if (hasFiles(e)) e.preventDefault(); }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        const entries = Array.from(e.dataTransfer.items).map((i) => i.webkitGetAsEntry()).filter((x): x is FileSystemEntry => !!x);
        const picked = entries.length ? entries : Array.from(e.dataTransfer.files);
        if (!picked.length) return;
        void importDropped(path, picked, () => undefined).then(async (r) => {
          await useAssets.getState().load(path).catch(() => undefined);
          useUi.getState().openDoc({ kind: "assets" });
          if (r.count) toast({ kind: "success", title: `${r.count} ${r.count === 1 ? "archivo añadido" : "archivos añadidos"} a ${r.dest}/`, detail: r.names.join(", ") });
          if (r.skipped.length) toast({ kind: "error", title: `${r.skipped.length} archivos demasiado grandes (más de 10 MB) no se copiaron` });
          if (!r.count && !r.skipped.length) toast({ kind: "error", title: "No había archivos que importar" });
        }, (err) => toast({ kind: "error", title: "No se pudo importar", detail: String(err) }));
      }}
    >
      {!viewportMax && <Toolbar path={path} />}
      {/* Full view: drag strip under the macOS traffic lights so they never sit on the tabs. */}
      {viewportMax && isMac && isTauri && <div {...windowDragProps} className="h-7 shrink-0" />}
      <div className={cn("flex min-h-0 flex-1", !viewportMax && "px-1.5")}>
        {!viewportMax && leftOpen && <>
        <div style={{ width: leftWidth }} className="flex shrink-0">
          <Dock title="Proyecto" icon={<Folder size={13} />} className="flex-1" actions={<button title={`Ocultar barra lateral (${modKey}B)`} onClick={() => set({ leftOpen: false })} className="grid h-6 w-6 place-items-center rounded-md text-faint hover:bg-surface-2 hover:text-fg"><PanelLeftClose size={14} /></button>}>
            <ProjectDock path={path} />
          </Dock>
        </div>
        <VSplit size={leftWidth} min={180} max={420} dir={1} onCommit={(leftWidth) => set({ leftWidth })} />
        </>}
        <div className="relative flex min-w-0 flex-1 flex-col">
          <ErrorBoundary label="Viewport"><CenterDock /></ErrorBoundary>
          {bottomOpen && !viewportMax && !centerTakesBottom && <HSplit size={bottomHeight} min={120} max={520} onCommit={(bottomHeight) => set({ bottomHeight })} />}
          {!viewportMax && !centerTakesBottom && (
            <motion.div
              initial={false}
              animate={{ height: bottomOpen ? bottomHeight : 36 }}
              transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
              onAnimationComplete={() => { if (!bottomOpen) setShelfClosed(true); }}
              className="mt-1.5 flex shrink-0 flex-col overflow-hidden"
            >
              {bottomOpen || !shelfClosed ? (
                <div style={{ height: bottomHeight }} className="flex min-h-0 flex-col"><BottomDock path={path} /></div>
              ) : (
                <div onClick={() => set({ bottomOpen: true })} className="panel flex h-9 shrink-0 cursor-default items-center gap-0.5 px-1">
                  {([
                    ["consola", "Consola", <Terminal key="c" size={12} />],
                    ["terminal", "Terminal", <Terminal key="t" size={12} />],
                    ["discord", "Discord", <Hash key="d" size={12} />],
                    ["web", "Web", <Globe key="w" size={12} />],
                    ["git", "Git", <GitBranch key="g" size={12} />],
                  ] as const).map(([id, label, icon]) => (
                    <button key={id} type="button" onClick={(e) => { e.stopPropagation(); set({ bottomOpen: true, bottomTab: id }); }} onDragEnter={id === "discord" ? revealDiscord : undefined} className="flex h-7 cursor-default items-center gap-1.5 rounded-md px-2.5 text-[12px] text-muted transition-colors hover:bg-surface-2 hover:text-fg">
                      {icon}{label}
                    </button>
                  ))}
                  <span className="flex-1 self-stretch" />
                  <span className="grid h-7 w-7 place-items-center text-muted"><ChevronUp size={14} /></span>
                </div>
              )}
            </motion.div>
          )}
        </div>
        {!viewportMax && !centerTakesChat && <>
        <VSplit size={rightWidth} min={320} max={720} dir={-1} onCommit={(rightWidth) => set({ rightWidth })} />
        <div style={{ width: rightWidth }} className="panel shrink-0">
          <ErrorBoundary label="Asistente"><AssistantDock path={path} /></ErrorBoundary>
        </div>
        </>}
      </div>
      {!viewportMax && <StatusBar path={path} />}
    </div>
  );
}
