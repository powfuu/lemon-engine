import { invoke } from "@tauri-apps/api/core";
import { AnimatePresence, motion } from "framer-motion";
import { backdrop, dialog, ease, spring } from "../../lib/motion";
import { createPortal } from "react-dom";
import { useOverlay } from "../../lib/useOverlay";
import { useShallow } from "zustand/react/shallow";
import { internal, projectFile, startDrag } from "../../features/studio/transfers";
import { FileActions } from "../studio/DeleteFile";
import { ProjectTerminal } from "./ProjectTerminal";
import { Box, Brain, Check, FlaskConical, Workflow, Music } from "lucide-react";
import { Models2DView } from "../models2d/Models2DView";
import { SoundView } from "../sound/SoundView";
import { SoundPlayerBar } from "../sound/SoundPlayerBar";
import { StoriesView } from "../stories/StoriesView";
import { DriveView } from "../drive/DriveView";
import { KnowledgeView } from "../knowledge/KnowledgeView";
import { Images, BookOpen, BookText, ChevronDown, ChevronRight, ChevronUp, File, Folder, Gamepad2, GitBranch, Globe, Hash, Monitor, Play, Settings, Smartphone, Square, Terminal, X, Maximize2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLibrary, projectName } from "../../features/library/libraryStore";
import { gameBounds, useGodot } from "../../features/godot/godotStore";
import { useGit } from "../../features/git/gitStore";
import { isUnread, useDiscord } from "../../features/discord/discord";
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
import { TestsList } from "./ScriptRunner";
import { useAssets } from "../../features/studio/assets";
import { AssetBrowser, importDropped } from "../studio/AssetBrowser";
import { discordTarget } from "../../features/studio/discordDrop";
import { DiscordSetup } from "../discord/DiscordSetup";
import { Menu } from "../ui/Menu";
import { UsageChip } from "./UsageChip";
import { Command, FolderOpen, LibraryBig, MoreHorizontal, ShieldCheck, PanelLeftClose, PanelLeftOpen, PanelRightOpen, Zap, ExternalLink } from "lucide-react";
import { modKey } from "../../lib/platform";
import { useRemote } from "../../features/remote/remote";

/**
 * Side panels (Proyecto on the left, Asistente on the right) slide in and out from their edge with
 * a GPU transform. Their space is reserved/freed in a single step, so the centre (and the native
 * game window) resizes once per toggle instead of on every frame, which looked jerky.
 */
const sidePanel = (from: -1 | 1) => ({
  initial: { x: from * 36, opacity: 0 },
  animate: { x: 0, opacity: 1, transition: spring.smooth },
  exit: { x: from * 36, opacity: 0, transition: { duration: 0.16, ease: ease.in } },
});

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

function Toolbar({ path }: { path: string }) {
  const g = useGodot(useShallow(({ mode, status, hotReload, detached, reload, setMode, setHotReload, setDetached, stop }) => ({ mode, status, hotReload, detached, reload, setMode, setHotReload, setDetached, stop })));
  const leftOpen = useUi((s) => s.leftOpen);
  const rightOpen = useUi((s) => s.rightOpen);
  const in3d = useUi((s) => s.activeDoc === "models" || s.activeDoc === "stories"); // these tabs have their own chat instead of the assistant dock
  const remoteOn = useRemote((s) => s.session !== null);
  const gameIcon = useLibrary((s) => s.items.find((i) => i.path === path)?.icon);
  const playing = g.status === "running" || g.status === "exporting";
  return (
    <header {...windowDragProps} style={windowControlsPad} className="flex h-12 shrink-0 items-center gap-1 px-2.5">
      {!leftOpen && (
        <button title={`Mostrar barra lateral (${modKey}B)`} onClick={() => useUi.getState().set({ leftOpen: true })} className="mr-1 grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg"><PanelLeftOpen size={16} /></button>
      )}
      {gameIcon
        ? <img src={gameIcon} alt="" width={18} height={18} draggable={false} className="rounded-[5px] object-cover" />
        : <LogoMark size={16} />}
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
      </div>
      <div className="flex-1" />

      {!rightOpen && !in3d && (
        <button title={`Mostrar asistente (${modKey}${isMac ? "⌥" : "+Alt+"}B)`} onClick={() => useUi.getState().set({ rightOpen: true })} className="mr-1 flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] text-muted hover:bg-surface-2 hover:text-fg">
          <PanelRightOpen size={15} /> Asistente
        </button>
      )}
      <Menu
        label="Más opciones"
        trigger={<MoreHorizontal size={16} />}
        items={[
          { icon: <Command size={14} />, label: "Paleta de comandos", hint: `${modKey}K`, onSelect: () => useUi.setState({ paletteOpen: true }) },
          { icon: <Zap size={14} />, label: "Hot reload", active: g.hotReload, onSelect: () => g.setHotReload(!g.hotReload) },
          { icon: <ExternalLink size={14} />, label: "Ventana aparte", active: g.detached, disabled: !isTauri, onSelect: () => g.setDetached(!g.detached) },
          { icon: <Smartphone size={14} />, label: "Control desde el móvil", active: remoteOn, onSelect: () => useRemote.getState().open() },
          { icon: <Box size={14} />, label: "Personajes 2D", onSelect: () => useUi.getState().openDoc({ kind: "models" }) },
          { icon: <BookText size={14} />, label: "Historias y notas", onSelect: () => useUi.getState().openDoc({ kind: "stories" }) },
          { icon: <Workflow size={14} />, label: "Motor Drive AI", onSelect: () => useUi.getState().openDoc({ kind: "drive" }) },
          { icon: <Brain size={14} />, label: "Intelligent Plus", onSelect: () => useUi.getState().openDoc({ kind: "knowledge" }) },
          { icon: <ShieldCheck size={14} />, label: "Agente del proyecto", onSelect: () => useUi.setState({ agentConfigOpen: true }) },
          { icon: <LibraryBig size={14} />, label: "Volver a la biblioteca", onSelect: () => useLibrary.getState().close() },
          { icon: <Settings size={14} />, label: "Ajustes", hint: `${modKey},`, onSelect: () => useUi.getState().setSettingsOpen(true) },
        ]}
      />
    </header>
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
      {item({ kind: "models" }, <Box size={13} className="text-accent" />, "Personajes 2D")}
      {item({ kind: "stories" }, <BookText size={13} className="text-accent" />, "Historias y notas")}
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
  const { docs: opened, activeDoc, setActiveDoc, closeDoc } = useUi();
  // Tests and 3D are always there, right after Juego (pinned like it, not closable).
  const docs: CenterDoc[] = [opened[0]!, { kind: "models" }, { kind: "sound" }, { kind: "stories" }, ...opened.slice(1).filter((d) => d.kind !== "tests" && d.kind !== "models" && d.kind !== "sound" && d.kind !== "stories"), { kind: "tests" }];
  const detached = useGodot((s) => s.detached);
  const path = useLibrary((s) => s.current);
  const doc = docs.find((d) => docKey(d) === activeDoc) ?? docs[0]!;
  const testScript = useGodot((s) => s.testScript);
  const testStatus = useGodot((s) => s.status);
  const label = (d: CenterDoc) => (d.kind === "game" ? "Juego" : d.kind === "tests" ? "Tests" : d.kind === "models" ? "2D" : d.kind === "sound" ? "Sonidos" : d.kind === "stories" ? "Historias" : d.kind === "assets" ? "Assets" : d.kind === "drive" ? "Motor Drive AI" : d.kind === "knowledge" ? "Intelligent Plus" : d.kind === "file" ? d.path.split("/").pop()! : `${SECTION_LABEL[d.id]} · ${SCOPE_LABEL[d.scope]}`);
  return (
    <section className="panel flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="panel-header no-scrollbar flex h-9 shrink-0 items-center gap-1 overflow-x-auto px-1.5">
        {docs.map((d) => {
          const k = docKey(d);
          return (
            <div key={k} {...(d.kind === "assets" && path ? discordTarget(path) : {})} className={cn("group relative flex h-7 shrink-0 items-center gap-1.5 rounded-md pl-2.5 pr-1 text-[12px] transition-colors", k === activeDoc ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface hover:text-fg-2")}>
              {k === activeDoc && <span className="absolute inset-x-2.5 -bottom-[5px] h-px bg-accent shadow-[0_0_8px_var(--color-accent)]" />}
              <button onClick={() => setActiveDoc(k)} className="flex items-center gap-1.5">
                {d.kind === "game" ? <Gamepad2 size={13} /> : d.kind === "tests" ? <FlaskConical size={13} /> : d.kind === "models" ? <Box size={13} /> : d.kind === "sound" ? <Music size={13} /> : d.kind === "stories" ? <BookText size={13} /> : d.kind === "assets" ? <Images size={13} /> : d.kind === "drive" ? <Workflow size={13} /> : d.kind === "knowledge" ? <Brain size={13} /> : d.kind === "file" ? <File size={13} /> : <BookOpen size={13} />}
                {label(d)}
              </button>
              {d.kind !== "game" && d.kind !== "tests" && d.kind !== "models" && d.kind !== "sound" && d.kind !== "stories" ? (
                <button onClick={() => closeDoc(k)} title="Cerrar" className="rounded p-0.5 opacity-0 hover:bg-surface-2 group-hover:opacity-100"><X size={11} /></button>
              ) : <span className="w-1" />}
            </div>
          );
        })}
      </header>
      <div className="relative min-h-0 flex-1">
        {/* The game stays mounted while in the editor so the native window never has to be rebuilt. */}
        {/* Tests show the same embedded runtime, under a bar naming the script that runs. */}
        <div className={cn("absolute inset-x-0 bottom-0", doc.kind === "tests" ? "top-8" : "top-0", (!(doc.kind === "game" || (doc.kind === "tests" && testScript && (testStatus === "running" || testStatus === "exporting"))) || detached) && "invisible pointer-events-none")}><GodotPanel root={path} /></div>
        {doc.kind === "tests" ? <TestsBar root={path} /> : null}
        {doc.kind === "game" && detached && path ? <DetachedFill path={path} /> : doc.kind === "game" || doc.kind === "tests" ? null : doc.kind === "assets" ? (path && <AssetBrowser root={path} />) : doc.kind === "models" ? (path && <Models2DView key={path} root={path} />) : doc.kind === "sound" ? (path && <SoundView key={path} root={path} />) : doc.kind === "stories" ? (path && <StoriesView key={path} root={path} />) : doc.kind === "drive" ? (path && <DriveView root={path} />) : doc.kind === "knowledge" ? (path && <KnowledgeView root={path} />) : doc.kind === "file" ? (path && <FileViewer key={doc.path} root={path} file={doc.path} />) : <div data-resize-hold className="absolute inset-0 overflow-auto"><SectionView key={docKey(doc)} scope={doc.scope} id={doc.id} /></div>}
      </div>
    </section>
  );
}

/** Tests tab header: which script runs in the embedded view, and the ways out. */
function TestsBar({ root }: { root: string | null }) {
  const { testScript, status, stop, runNative } = useGodot(useShallow(({ testScript, status, stop, runNative }) => ({ testScript, status, stop, runNative })));
  const back = () => { void runNative(); useUi.getState().setActiveDoc("game"); };
  const toList = () => { stop(); useGodot.setState({ testScript: null, testLive: false }); };
  if (!testScript) return root ? <TestsList root={root} /> : <div className="p-6 text-[12.5px] text-faint">Abre un proyecto para ver sus pruebas.</div>;
  const running = status === "running" || status === "exporting";
  return (
    <>
    {!running && <TestResult script={testScript} failed={status === "error"} />}
    <div className="absolute inset-x-0 top-0 flex h-8 items-center gap-2 border-b border-line-soft px-3 text-[11.5px] text-muted">
      <button onClick={toList} title="Volver a la lista de pruebas" className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-surface-2 hover:text-fg"><ChevronRight size={12} className="rotate-180" /> Pruebas</button>
      <FlaskConical size={12} className="text-accent" />
      <span className="selectable truncate font-mono text-fg-2">{testScript}</span>
      <span className={running ? "text-accent" : status === "error" ? "text-error" : "text-faint"}>{status === "exporting" ? "Iniciando…" : running ? "En marcha" : status === "error" ? "Falló (mira la consola)" : "Terminado"}</span>
      <div className="flex-1" />
      {running && <button onClick={stop} className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-surface-2 hover:text-fg"><Square size={11} /> Detener</button>}
      {!running && <button onClick={() => void useGodot.getState().runScript(testScript)} className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-surface-2 hover:text-fg"><Play size={11} /> Otra vez</button>}
      <button onClick={back} className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-surface-2 hover:text-fg"><Gamepad2 size={12} /> Volver al juego</button>
    </div>
    </>
  );
}

/** What a test that already finished left behind: pass/fail and its Godot output. */
function TestResult({ script, failed }: { script: string; failed: boolean }) {
  const log = useGodot((s) => s.log);
  const start = log.lastIndexOf(`# Ejecutando ${script}`);
  const lines = (start >= 0 ? log.slice(start + 1) : log).map((l) => l.trimEnd()).filter(Boolean);
  const end = lines.findLast?.((l) => l.startsWith("# El script terminó")) ?? "";
  const code = /código (-?\d+|\?)/.exec(end)?.[1];
  const bad = failed || (code !== undefined && code !== "0") || lines.some((l) => /SCRIPT ERROR|Assertion failed|Parse Error/.test(l));
  return (
    <div className="absolute inset-x-0 bottom-0 top-8 flex flex-col">
      <div className={cn("flex shrink-0 items-center gap-2 px-4 py-3 text-[13px] font-medium", bad ? "bg-error/10 text-error" : "bg-success/10 text-success")}>
        {bad ? <X size={15} /> : <Check size={15} />}
        {bad ? "La prueba falló" : "La prueba pasó"}
        {code !== undefined && <span className="text-[11.5px] font-normal text-faint">código {code}</span>}
        <span className="ml-2 text-[11.5px] font-normal text-faint">Terminó. Si no viste nada es que solo comprueba (no dibuja): su resultado queda aquí.</span>
      </div>
      <pre data-resize-hold className="selectable m-0 min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words bg-term px-4 py-2 font-mono text-[11.5px] leading-5 text-fg-2">{lines.join("\n") || "Sin salida."}</pre>
    </div>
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
  const { connected, channels, guildId, loadChannels, lastRead } = useDiscord();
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
            <span className="min-w-0 flex-1 truncate">{c.name}</span>
            {c.id !== current?.id && isUnread(c, lastRead) && <span title="Mensajes sin leer" className="size-2 shrink-0 rounded-full bg-accent" />}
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
  if (ui.bottomFloat) { if (ui.bottomTab !== "discord") ui.set({ bottomTab: "discord" }); return; }
  if (!ui.bottomOpen || ui.bottomTab !== "discord") ui.set({ bottomOpen: true, bottomTab: "discord" });
}

/** `bodyReady=false`: header only; the (heavy) tab content mounts once the opening animation ends. */
function BottomDock({ path, embedded = false, floating = false, bodyReady = true }: { path: string; embedded?: boolean; floating?: boolean; bodyReady?: boolean }) {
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
    <section className={cn("flex min-h-0 flex-1 flex-col", !floating && "panel")}>
      <header onClick={() => { if (!embedded && !floating) set({ bottomOpen: false }); }} title={embedded || floating ? undefined : "Ocultar panel"} className={cn("flex shrink-0 cursor-default items-stretch", floating ? "h-11 border-b border-line-soft px-2" : "panel-header h-9 px-1")}>
        <div onClick={(e) => e.stopPropagation()}>
          <DockTabs tabs={tabs} value={tab} onChange={(bottomTab) => {
            if (!embedded && !floating && bottomTab === tab) set({ bottomOpen: false });
            else set({ bottomTab });
          }} />
        </div>
        <div className="flex-1" />
        {floating ? <>
          <button type="button" onClick={() => set({ bottomFloat: false, bottomOpen: true })} title="Cerrar (Esc)" aria-label="Cerrar" className="my-auto grid h-7 w-7 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"><ChevronDown size={18} /></button>
        </> : !embedded && <>
          <button type="button" onClick={(e) => { e.stopPropagation(); void openFloatingDock(); }} title="Ampliar en ventana flotante" aria-label="Ampliar en ventana flotante" className="cursor-default px-2 text-muted hover:text-fg"><Maximize2 size={13} /></button>
          <button type="button" onClick={() => set({ bottomOpen: false })} title="Ocultar panel" className="cursor-default px-2 text-muted hover:text-fg"><ChevronDown size={14} /></button>
        </>}
      </header>
      <div className="relative min-h-0 flex-1">
        {bodyReady && (
          <motion.div className="absolute inset-0" initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { duration: 0.18, ease: ease.out } }}>
            <ErrorBoundary label="Panel inferior">
              {started && <ProjectTerminal path={path} visible={tab === "terminal"} />}
              {tab === "consola" && <ConsoleView />}
              {tab === "discord" && <DiscordDock />}
              {tab === "web" && <WebPanel root={path} />}
              {tab === "git" && <div data-resize-hold className="absolute inset-0 overflow-auto"><GitPanel path={path} full /></div>}
            </ErrorBoundary>
          </motion.div>
        )}
      </div>
    </section>
  );
}

type FrozenFrame = { url: string; x: number; y: number; w: number; h: number };

/**
 * The game frame, blurred once into a tiny JPEG. Decoding happens off the main thread
 * (createImageBitmap) and the blur runs on a 320 px canvas, so opening the panel never decodes
 * a multi-megabyte PNG or runs a large CSS blur while it animates.
 */
async function blurredThumb(pngDataUrl: string): Promise<string> {
  const blob = await (await fetch(pngDataUrl)).blob();
  const bmp = await createImageBitmap(blob);
  const w = 320;
  const h = Math.max(1, Math.round((bmp.height / bmp.width) * w));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.filter = "blur(6px) saturate(1.1)";
  // Draw a bit larger so the blur does not fade the edges to transparent.
  ctx.drawImage(bmp, -12, -12, w + 24, h + 24);
  bmp.close();
  return c.toDataURL("image/jpeg", 0.82);
}
let frozenFrame: FrozenFrame | null = null;
let opening = false;

/**
 * Opens the floating bottom panel. The native game is an OS window above the page, so CSS
 * cannot blur it: first grab a small thumbnail of its frame (a few ms, never more than 0.35 s), then open the
 * panel with that frame blurred in its place while the real window is hidden.
 */
async function openFloatingDock() {
  if (opening || useUi.getState().bottomFloat) return;
  opening = true;
  frozenFrame = null;
  try {
    const g = useGodot.getState();
    const b = gameBounds();
    if (isTauri && b?.visible && g.mode !== "web" && !g.detached && g.status === "running") {
      const url = await Promise.race([
        invoke<string>("godot_frame").catch(() => null),
        new Promise<null>((r) => window.setTimeout(() => r(null), 350)),
      ]);
      const small = url ? await blurredThumb(url).catch(() => null) : null;
      if (small) frozenFrame = { url: small, x: b.x, y: b.y, w: b.width, h: b.height };
    }
  } finally {
    opening = false;
    useUi.getState().set({ bottomFloat: true });
  }
}

/**
 * Bottom panel as a large, centered floating window. Esc, the backdrop or the X close it; the
 * minimize button docks it back. Dragging something out of it (a Discord image, a file) lets the
 * drag pass through to the editor behind: the backdrop steps aside and the window fades until the drop.
 */
function FloatingDock({ path }: { path: string }) {
  const set = useUi((s) => s.set);
  const panel = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  // The game's frame was captured before opening (openFloatingDock); the real window steps
  // aside from the very first paint, so it never shows on top of the panel.
  const [frame] = useState(() => frozenFrame);
  // Mount the tab content only after the window has landed: a heavy first frame was the stutter.
  const [entered, setEntered] = useState(false);
  useOverlay(true);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // Esc inside the terminal belongs to the terminal.
      if ((e.target as HTMLElement).closest?.(".xterm")) return;
      e.preventDefault();
      set({ bottomFloat: false });
    };
    const start = (e: DragEvent) => { if (panel.current?.contains(e.target as Node)) setDragging(true); };
    const end = () => setDragging(false);
    window.addEventListener("keydown", onKey);
    document.addEventListener("dragstart", start, true);
    document.addEventListener("dragend", end, true);
    document.addEventListener("drop", end, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("dragstart", start, true);
      document.removeEventListener("dragend", end, true);
      document.removeEventListener("drop", end, true);
    };
  }, [set]);
  return createPortal(
    <motion.div
      {...backdrop}
      className={cn("fixed inset-0 z-40 grid place-items-center p-8", dragging && "pointer-events-none")}
      onMouseDown={(e) => e.target === e.currentTarget && set({ bottomFloat: false })}
    >
      {/* Frozen, blurred game frame where the native game was (it is hidden meanwhile). */}
      {frame && (
        <div className="pointer-events-none absolute overflow-hidden" style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h }}>
          {/* Already blurred and tiny: stretching it costs nothing per frame (no CSS filter). */}
          <img src={frame.url} alt="" decoding="sync" className="size-full scale-105 object-cover" />
        </div>
      )}
      {/* Dim + blur everything behind; clears while dragging so you can see where to drop. */}
      {/* Plain dim, no backdrop-filter: a full-screen blur re-rendered every frame was the opening lag. */}
      <div className={cn("pointer-events-none absolute inset-0 bg-black/55 transition-[opacity] duration-200 ease-[var(--ease-out)]", dragging && "opacity-0")} />
      {/* While dragging out of it the window gets out of the way entirely; it comes back on drop. */}
      <div className={cn("relative transition-[opacity,transform] duration-200 ease-[var(--ease-out)]", dragging && "pointer-events-none scale-[0.96] opacity-0")}>
        <motion.div
          ref={panel}
          role="dialog"
          aria-label="Panel inferior ampliado"
          {...dialog}
          onAnimationComplete={() => setEntered(true)}
          style={{ width: "min(1240px, 90vw)", height: "min(860px, 84vh)" }}
          // Own compositor layer: the spring moves a texture instead of repainting the panel.
          className="panel flex flex-col overflow-hidden shadow-pop [will-change:transform,opacity]"
        >
          <BottomDock path={path} floating bodyReady={entered} />
        </motion.div>
      </div>
    </motion.div>,
    document.body,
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
      <SoundPlayerBar />
      {status && <span className="flex items-center gap-1"><GitBranch size={10} />{status.branch}{status.files.length ? ` · ${status.files.length}` : ""}</span>}
      <span className={cn("flex items-center gap-1.5", g.status === "running" && "text-success", g.status === "error" && "text-error")}>
        <span className={cn("h-1.5 w-1.5 rounded-full bg-current", g.status === "running" && "animate-pulse")} /> {STATUS[g.status]} · {g.mode === "web" ? "Web" : g.mode === "integrated" ? "Integrado" : "Ventana"}
      </span>
    </footer>
  );
}

/** Engine-style editor: toolbar, Project dock (left), Viewport (center), assistant (right), tabs (bottom). */
export function EditorView({ path }: { path: string }) {
  const { leftWidth, rightWidth, bottomHeight, bottomOpen: dockOpen, bottomFloat, leftOpen, rightOpen, viewportMax, detachedFill, activeDoc, set } = useUi();
  // While it floats, the docked shelf stays folded: one terminal, one Discord view.
  const bottomOpen = dockOpen && !bottomFloat;
  const detached = useGodot((s) => s.detached);
  const centerTakes = detached && activeDoc === "game" && !viewportMax;
  const centerTakesChat = centerTakes && detachedFill === "chat";
  const centerTakesBottom = centerTakes && detachedFill === "dock";
  // ⌘B / Ctrl+B toggles the Project sidebar; with Alt, the assistant dock.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // e.code: with Alt (⌥ on macOS) e.key is not "b".
      if ((e.metaKey || e.ctrlKey) && e.code === "KeyB" && !(e.target as HTMLElement).closest?.("input, textarea")) {
        e.preventDefault();
        const ui = useUi.getState();
        // ⌘⌥B / Ctrl+Alt+B toggles the assistant dock.
        if (e.altKey) ui.set({ rightOpen: !ui.rightOpen });
        else ui.set({ leftOpen: !ui.leftOpen });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => { void useGodot.getState().open(path); }, [path]);
  const [shelfClosed, setShelfClosed] = useState(!bottomOpen);
  // Content mounts after the slide-in (already open at launch: right away).
  const [shelfReady, setShelfReady] = useState(bottomOpen);
  // No entrance animation on the first paint, only on user toggles.
  const shelfMounted = useRef(false);
  useEffect(() => { shelfMounted.current = true; }, []);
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
        <AnimatePresence initial={false}>
        {!viewportMax && leftOpen && (
        <motion.div key="left-side" {...sidePanel(-1)} className="flex shrink-0 [will-change:transform,opacity]">
        <div style={{ width: leftWidth }} className="flex shrink-0">
          <Dock title="Proyecto" icon={<Folder size={13} />} className="flex-1" actions={<div className="flex items-center gap-0.5">
            <button title={isMac ? "Abrir la carpeta del proyecto en Finder" : "Abrir la carpeta del proyecto en el Explorador"} disabled={!path || !isTauri} onClick={() => path && void invoke("project_reveal", { root: path }).catch((e) => toast({ kind: "error", title: "No se pudo abrir la carpeta", detail: String(e) }))} className="grid h-6 w-6 place-items-center rounded-md text-faint hover:bg-surface-2 hover:text-fg disabled:opacity-40"><FolderOpen size={14} /></button>
            <button title={`Ocultar barra lateral (${modKey}B)`} onClick={() => set({ leftOpen: false })} className="grid h-6 w-6 place-items-center rounded-md text-faint hover:bg-surface-2 hover:text-fg"><PanelLeftClose size={14} /></button>
          </div>}>
            <ProjectDock path={path} />
          </Dock>
        </div>
        <VSplit size={leftWidth} min={180} max={420} dir={1} onCommit={(leftWidth) => set({ leftWidth })} />
        </motion.div>
        )}
        </AnimatePresence>
        <div className="relative flex min-w-0 flex-1 flex-col">
          <ErrorBoundary label="Viewport"><CenterDock /></ErrorBoundary>
          {bottomOpen && !viewportMax && !centerTakesBottom && <HSplit size={bottomHeight} min={120} max={520} onCommit={(bottomHeight) => set({ bottomHeight })} />}
          {!viewportMax && !centerTakesBottom && (
            // The space is reserved in one step (one layout pass, one resize of the native game);
            // only the panel moves, with a GPU transform. Animating height re-laid out the editor
            // and resized the game window on every frame.
            <div style={{ height: bottomOpen || !shelfClosed ? bottomHeight : 36 }} className="mt-1.5 flex shrink-0 flex-col overflow-hidden">
              {bottomOpen || !shelfClosed ? (
                <motion.div
                  key="shelf-open"
                  initial={shelfMounted.current ? { y: 28, opacity: 0 } : false}
                  animate={bottomOpen ? { y: 0, opacity: 1, transition: spring.smooth } : { y: 28, opacity: 0, transition: { duration: 0.16, ease: ease.in } }}
                  onAnimationComplete={() => { if (!bottomOpen) { setShelfClosed(true); setShelfReady(false); } else setShelfReady(true); }}
                  style={{ height: bottomHeight }}
                  className="flex min-h-0 flex-col [will-change:transform,opacity]"
                >
                  <BottomDock path={path} bodyReady={shelfReady} />
                </motion.div>
              ) : (
                <motion.div key="shelf-strip" initial={shelfMounted.current ? { opacity: 0, y: 6 } : false} animate={{ opacity: 1, y: 0, transition: { duration: 0.2, ease: ease.out } }} onClick={() => set({ bottomOpen: true })} className="panel flex h-9 shrink-0 cursor-default items-center gap-0.5 px-1">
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
                  <button type="button" onClick={(e) => { e.stopPropagation(); void openFloatingDock(); }} title="Ampliar en ventana flotante" aria-label="Ampliar en ventana flotante" className="grid h-7 w-7 cursor-default place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"><Maximize2 size={13} /></button>
                  <span className="grid h-7 w-7 place-items-center text-muted"><ChevronUp size={14} /></span>
                </motion.div>
              )}
            </div>
          )}
        </div>
        <AnimatePresence initial={false}>
        {!viewportMax && !centerTakesChat && activeDoc !== "models" && activeDoc !== "stories" && rightOpen && (
        <motion.div key="right-side" {...sidePanel(1)} className="flex shrink-0 [will-change:transform,opacity]">
        <VSplit size={rightWidth} min={320} max={720} dir={-1} onCommit={(rightWidth) => set({ rightWidth })} />
        <div style={{ width: rightWidth }} className="panel shrink-0">
          <ErrorBoundary label="Asistente"><AssistantDock path={path} /></ErrorBoundary>
        </div>
        </motion.div>
        )}
        </AnimatePresence>
      </div>
      {!viewportMax && <StatusBar path={path} />}
      <AnimatePresence>{bottomFloat && !viewportMax && <FloatingDock key="float" path={path} />}</AnimatePresence>
    </div>
  );
}
