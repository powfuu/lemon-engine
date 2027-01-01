import { AnimatePresence, motion } from "framer-motion";
import { backdrop, popover } from "../../lib/motion";
import {
  AppWindow, BookOpen, Camera, CornerDownLeft, FileCode2, Folder, Gamepad2, GitBranch, Globe, Hash, Image as ImageIcon, KeyRound, LibraryBig,
  Maximize2, MessageSquare, Palette, PanelLeft, PanelRight, Plus, RotateCw, ShieldCheck, Smartphone, MessageSquarePlus, PanelBottom, PanelsTopLeft, Pause, Play, Search, Settings, Square, Terminal,
  Box,
} from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useUi } from "../../stores/uiStore";
import { useLibrary } from "../../features/library/libraryStore";
import { useGodot } from "../../features/godot/godotStore";
import { useChats } from "../../features/chat/chatStore";
import { newSession, newThread } from "../../features/chat/activeThread";
import { isDockChat } from "../../features/chat/sessions";
import { useAssets } from "../../features/studio/assets";
import { useSettings } from "../../stores/settingsStore";
import { command as godotCommand } from "../../features/godot/viewport";
import { parseQuery, rank, type Scope } from "../../features/palette/match";
import { screenshot } from "../../features/godot/capture";
import { useOverlay } from "../../lib/useOverlay";
import { isMac, modKey } from "../../lib/platform";
import { cn } from "../../lib/cn";
import { THEMES } from "../../features/theme/themes";
import { SECTIONS, SECTION_LABEL } from "../../features/sections/sections";
import { useRemote } from "../../features/remote/remote";

interface Item { id: string; group: string; icon: ReactNode; label: string; hint?: string; keys?: string; run: () => void }

const CODE = /\.(gd|gdshader|tscn|tres|cfg|json|md|txt|cs|godot|import)$/i;
const GROUP_ORDER = ["Acciones", "Temas", "Assets", "Archivos", "Conversaciones", "Proyectos"];

/** Builds every action available right now (editor actions only when a project is open). */
function actions(close: () => void): Item[] {
  const ui = useUi.getState();
  const project = useLibrary.getState().current;
  const g = useGodot.getState();
  const run = (fn: () => unknown) => () => { close(); void fn(); };
  const a: Item[] = [];
  if (project) {
    a.push(
      { id: "play", group: "Acciones", icon: <Play size={14} />, label: "Jugar / recargar", run: run(() => g.reload()) },
      { id: "stop", group: "Acciones", icon: <Square size={13} />, label: "Detener juego", run: run(() => g.stop()) },
      { id: "pause", group: "Acciones", icon: <Pause size={14} />, label: "Pausar / reanudar juego", run: run(() => invoke("godot_command", { command: godotCommand("pause") })) },
      { id: "shot", group: "Acciones", icon: <Camera size={14} />, label: "Copiar captura del juego", run: run(() => void screenshot()) },
      { id: "full", group: "Acciones", icon: <Maximize2 size={14} />, label: "Pantalla completa del juego", keys: `${modKey}↵`, run: run(() => ui.set({ viewportMax: !useUi.getState().viewportMax })) },
      { id: "m-web", group: "Acciones", icon: <Globe size={14} />, label: "Modo Web", run: run(() => g.setMode("web")) },
      { id: "m-win", group: "Acciones", icon: <AppWindow size={14} />, label: "Modo Ventana", run: run(() => g.setMode("native")) },
      { id: "m-int", group: "Acciones", icon: <PanelsTopLeft size={14} />, label: "Modo Integrado", run: run(() => g.setMode("integrated")) },
      { id: "game", group: "Acciones", icon: <Gamepad2 size={14} />, label: "Ir al juego", run: run(() => ui.openDoc({ kind: "game" })) },
      { id: "assets", group: "Acciones", icon: <ImageIcon size={14} />, label: "Abrir assets y animaciones", run: run(() => ui.openDoc({ kind: "assets" })) },
      { id: "models", group: "Acciones", icon: <Box size={14} />, label: "Abrir Personajes 2D", run: run(() => ui.openDoc({ kind: "models" })) },
      { id: "right", group: "Acciones", icon: <PanelRight size={14} />, label: "Mostrar / ocultar asistente", keys: `${modKey}${isMac ? "⌥" : "+Alt+"}B`, run: run(() => ui.set({ rightOpen: !useUi.getState().rightOpen })) },
      { id: "left", group: "Acciones", icon: <PanelLeft size={14} />, label: "Mostrar / ocultar barra lateral", keys: `${modKey}B`, run: run(() => ui.set({ leftOpen: !useUi.getState().leftOpen })) },
      { id: "panel", group: "Acciones", icon: <PanelBottom size={14} />, label: "Mostrar / ocultar panel inferior", run: run(() => ui.set({ bottomOpen: !useUi.getState().bottomOpen })) },
      { id: "console", group: "Acciones", icon: <Terminal size={14} />, label: "Consola", run: run(() => ui.set({ bottomOpen: true, bottomTab: "consola" })) },
      { id: "discord", group: "Acciones", icon: <Hash size={14} />, label: "Discord", run: run(() => ui.set({ bottomOpen: true, bottomTab: "discord" })) },
      { id: "git", group: "Acciones", icon: <GitBranch size={14} />, label: "Git", run: run(() => ui.set({ bottomOpen: true, bottomTab: "git" })) },
      { id: "terminal", group: "Acciones", icon: <Terminal size={14} />, label: "Terminal", run: run(() => ui.set({ bottomOpen: true, bottomTab: "terminal" })) },
      { id: "webpanel", group: "Acciones", icon: <Globe size={14} />, label: "Panel web", run: run(() => ui.set({ bottomOpen: true, bottomTab: "web" })) },
      { id: "hot", group: "Acciones", icon: <Play size={14} />, label: g.hotReload ? "Desactivar hot reload" : "Activar hot reload", run: run(() => g.setHotReload(!g.hotReload)) },
      { id: "detach", group: "Acciones", icon: <AppWindow size={14} />, label: g.detached ? "Incrustar el juego" : "Juego en ventana aparte", run: run(() => g.setDetached(!g.detached)) },
      { id: "restart", group: "Acciones", icon: <RotateCw size={14} />, label: "Reiniciar Godot", run: run(() => g.reload(true)) },
      ...SECTIONS.map((id) => ({ id: `sec-${id}`, group: "Acciones", icon: <BookOpen size={14} />, label: `Sección ${SECTION_LABEL[id]}`, run: run(() => ui.openDoc({ kind: "section", scope: "game" as const, id })) })),
      { id: "agent-cfg", group: "Acciones", icon: <ShieldCheck size={14} />, label: "Agente del proyecto: reglas y presets", run: run(() => useUi.setState({ agentConfigOpen: true })) },
      { id: "new-session", group: "Acciones", icon: <Plus size={14} />, label: "Nueva sesión en paralelo en este chat", run: run(() => newSession(project)) },
      { id: "new-chat", group: "Acciones", icon: <MessageSquarePlus size={14} />, label: "Nueva conversación", run: run(() => newThread(project)) },
      { id: "library", group: "Acciones", icon: <LibraryBig size={14} />, label: "Volver a la biblioteca", run: run(() => useLibrary.getState().close()) },
    );
  }
  const engine = useSettings.getState().engine;
  a.push(
    { id: "engine", group: "Acciones", icon: <KeyRound size={14} />, label: engine === "codex" ? "Usar API key de OpenAI" : "Usar mi cuenta de ChatGPT (Codex)", run: run(() => useSettings.getState().set("engine", engine === "codex" ? "api" : "codex")) },
    { id: "remote", group: "Acciones", icon: <Smartphone size={14} />, label: "Control desde el móvil", run: run(() => useRemote.getState().open()) },
    { id: "settings", group: "Acciones", icon: <Settings size={14} />, label: "Ajustes", keys: `${modKey},`, run: run(() => ui.setSettingsOpen(true)) },
  );
  const theme = useSettings.getState().theme;
  for (const t of THEMES) a.push({ id: `theme-${t.id}`, group: "Temas", icon: <Palette size={14} />, label: `Tema ${t.name}`, hint: theme === t.id ? "activo" : undefined, run: run(() => useSettings.getState().set("theme", t.id)) });
  a.push({ id: "theme-system", group: "Temas", icon: <Palette size={14} />, label: "Tema del sistema", hint: theme === "system" ? "activo" : undefined, run: run(() => useSettings.getState().set("theme", "system")) });
  return a;
}

/** ⌘K / Ctrl+K: do everything from the keyboard. Prefixes: op (assets), opf (files), proj, chat, > (actions). */
export function CommandPalette() {
  const open = useUi((s) => s.paletteOpen);
  const project = useLibrary((s) => s.current);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [files, setFiles] = useState<string[]>([]);
  const list = useRef<HTMLDivElement>(null);
  useOverlay(open);
  const close = () => useUi.setState({ paletteOpen: false });

  // Global shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); useUi.setState((s) => ({ paletteOpen: !s.paletteOpen })); }
      else if (mod && e.key === ",") { e.preventDefault(); useUi.getState().setSettingsOpen(true); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Fresh data each time it opens.
  useEffect(() => {
    if (!open) return;
    setQ("");
    setActive(0);
    if (!project) return;
    if (useAssets.getState().root !== project) void useAssets.getState().load(project).catch(() => undefined);
    void invoke<string[]>("project_files", { root: project }).then(setFiles, () => setFiles([]));
  }, [open, project]);

  const { scope, term } = parseQuery(q);
  const items = useMemo<Item[]>(() => {
    if (!open) return [];
    const ui = useUi.getState();
    const want = (s: Scope) => scope === "all" || scope === s;
    const out: Item[] = [];
    if (want("action")) {
      const all = actions(close);
      out.push(...rank(all.filter((i) => i.group !== "Temas"), term, (i) => i.label, scope === "action" ? 80 : term ? 24 : 14));
      out.push(...rank(all.filter((i) => i.group === "Temas"), term, (i) => i.label, term ? 8 : 4));
    }
    if (project && want("asset"))
      out.push(...rank(useAssets.getState().items, term, (a) => a.path, scope === "asset" ? 60 : 6).map((a): Item => ({
        id: `a:${a.path}`, group: "Assets", icon: <ImageIcon size={14} />, label: a.path.split("/").pop()!, hint: a.path,
        run: () => { close(); ui.openDoc({ kind: "file", path: a.path }); },
      })));
    if (project && want("file"))
      out.push(...rank(files.filter((f) => scope === "file" || !!term || CODE.test(f)), term, (f) => f, scope === "file" ? 40 : term ? 16 : 6).map((f): Item => ({
        id: `f:${f}`, group: "Archivos", icon: <FileCode2 size={14} />, label: f.split("/").pop()!, hint: f,
        run: () => { close(); ui.openDoc({ kind: "file", path: f }); },
      })));
    if (project && want("chat"))
      out.push(...rank(Object.values(useChats.getState().threads).filter((t) => t.projectId === project && isDockChat(t)), term, (t) => t.title, scope === "chat" ? 40 : 4).map((t): Item => ({
        id: `c:${t.id}`, group: "Conversaciones", icon: <MessageSquare size={14} />, label: t.title, hint: t.busy ? "trabajando" : undefined,
        run: () => { close(); ui.setThread(project, t.id); },
      })));
    if (want("project"))
      out.push(...rank(useLibrary.getState().items, term, (p) => p.name, scope === "project" ? 40 : 4).map((p): Item => ({
        id: `p:${p.path}`, group: "Proyectos", icon: <Folder size={14} />, label: p.name, hint: p.path,
        run: () => { close(); useLibrary.getState().open(p.path); },
      })));
    return out.sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, scope, term, files, project]);

  useEffect(() => { setActive(0); }, [q]);
  useEffect(() => { list.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" }); }, [active]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(items.length - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); items[active]?.run(); }
    else if (e.key === "Escape") { e.preventDefault(); close(); }
  };

  let lastGroup = "";
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[100] flex items-start justify-center bg-black/40 pt-[14vh] backdrop-blur-[2px]" {...backdrop} onMouseDown={(e) => e.target === e.currentTarget && close()}>
          <motion.div
            role="dialog"
            aria-label="Paleta de comandos"
            {...popover("top")}
            className="flex max-h-[60vh] w-[620px] max-w-[92vw] flex-col overflow-hidden rounded-2xl bg-surface/90 shadow-pop backdrop-blur-2xl"
          >
            <label className="flex h-12 shrink-0 items-center gap-3 border-b border-line-soft px-4">
              <Search size={16} className="text-muted" />
              <input
                autoFocus
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={onKey}
                placeholder="Todo: acciones, temas, archivos… (op asset · opf archivo · proj · chat · >)"
                className="min-w-0 flex-1 bg-transparent text-[14px] text-fg outline-none placeholder:text-faint"
              />
              {scope !== "all" && <span className="rounded-md bg-accent/15 px-1.5 py-0.5 font-mono text-[10.5px] text-accent">{{ action: "acciones", asset: "assets", file: "archivos", project: "proyectos", chat: "chats" }[scope]}</span>}
            </label>
            <div ref={list} className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {items.length === 0 && <div className="px-3 py-8 text-center text-[12.5px] text-muted">Sin resultados</div>}
              {items.map((it, i) => {
                const heading = it.group !== lastGroup ? it.group : null;
                lastGroup = it.group;
                return (
                  <div key={it.id}>
                    {heading && <div className="px-2.5 pb-1 pt-2 text-[10.5px] font-medium uppercase tracking-wider text-faint">{heading}</div>}
                    <button
                      data-i={i}
                      onPointerMove={() => setActive(i)}
                      onClick={it.run}
                      className={cn("flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-left text-[13px]", i === active ? "bg-fg/[0.08] text-fg" : "text-fg-2")}
                    >
                      <span className="text-muted">{it.icon}</span>
                      <span className="min-w-0 truncate">{it.label}</span>
                      {it.hint && <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-faint">{it.hint}</span>}
                      {!it.hint && <span className="flex-1" />}
                      {it.keys && <kbd className="font-mono text-[10.5px] text-faint">{it.keys}</kbd>}
                      {i === active && <CornerDownLeft size={12} className="text-faint" />}
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="flex h-8 shrink-0 items-center gap-4 border-t border-line-soft px-4 text-[11px] text-faint">
              <span><kbd className="font-mono">↑↓</kbd> moverse</span>
              <span><kbd className="font-mono">↵</kbd> abrir</span>
              <span><kbd className="font-mono">esc</kbd> cerrar</span>
              <span className="flex-1" />
              <span className="font-mono">op · opf · proj · chat · &gt;</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
