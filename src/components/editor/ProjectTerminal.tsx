import { useEffect, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";

type PtyEvent = { event: "output"; data: string } | { event: "exit"; data: { code: number | null } };

export function ProjectTerminal({ path, visible }: { path: string; visible: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const [generation, restart] = useState(0);
  const [ended, setEnded] = useState(false);

  useEffect(() => {
    const node = host.current!;
    const term = new Terminal({ fontFamily: '"JetBrains Mono", monospace', fontSize: 12, cursorBlink: true });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(node);
    let disposed = false;
    let exited = false;
    let id: number | undefined;
    const fail = (error: unknown) => {
      if (!disposed && !exited) {
        term.writeln("\r\n" + String(error));
        setEnded(true);
      }
    };
    const resize = () => {
      if (id !== undefined && !exited) {
        void invoke("pty_resize", { id, cols: term.cols, rows: term.rows }).catch(fail);
      }
    };
    let shown = false;
    const layout = () => {
      const active = node.clientWidth > 0 && node.clientHeight > 0;
      if (active) {
        fit.fit();
        if (!shown) term.focus();
      }
      shown = active;
    };
    let raf = 0;
    const schedule = () => {
      if (document.documentElement.classList.contains("is-resizing") || raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (!document.documentElement.classList.contains("is-resizing")) layout();
      });
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(node);
    window.addEventListener("lemon-split-end", schedule);
    layout();
    term.onResize(resize);
    term.onData((data) => {
      if (id !== undefined && !exited) void invoke("pty_write", { id, data }).catch(fail);
    });
    const onEvent = new Channel<PtyEvent>();
    onEvent.onmessage = (msg) => {
      if (disposed) return;
      if (msg.event === "output") term.write(msg.data);
      else {
        exited = true;
        term.writeln("\r\nSesión finalizada");
        setEnded(true);
      }
    };
    const kill = (id: number) => void invoke("pty_kill", { id }).catch(() => {});
    async function start() {
      const [shell] = await invoke<{ path: string }[]>("list_shells");
      if (disposed) return;
      if (!shell) throw new Error("No se encontró un intérprete de comandos.");
      const options = { program: shell.path, cwd: path, cols: term.cols, rows: term.rows };
      const session = await invoke<{ id: number }>("pty_spawn", { options, onEvent });
      id = session.id;
      if (disposed) kill(id);
      else resize();
    }
    void start().catch(fail);
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      window.removeEventListener("lemon-split-end", schedule);
      observer.disconnect();
      if (id !== undefined && !exited) kill(id);
      term.dispose();
    };
  }, [path, generation]);

  return (
    <div hidden={!visible} data-resize-hold className="absolute inset-0 bg-black p-2" onKeyDown={(e) => e.stopPropagation()}>
      <div ref={host} className="h-full" />
      {ended && <button className="absolute right-3 top-2 rounded bg-surface px-3 py-1 text-xs text-fg"
        onClick={() => { setEnded(false); restart((n) => n + 1); }}>Nueva terminal</button>}
    </div>
  );
}
