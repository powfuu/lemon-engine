import { uid } from "../../lib/id";
import { gitService } from "../../services/git";
import { openai } from "../../services/openai";
import { exec, fs, type Roots } from "../../services/workspace";
import { claim } from "./claims";
import { mimeFor } from "../studio/media";
import { MAX_OUTPUT, MAX_READ, defaultImagePath, formatHits, truncate } from "./toolFormat";

export { defaultImagePath, formatHits, truncate };

export type ToolName = "list_files" | "read_file" | "search_files" | "write_file" | "edit_file" | "delete_file" | "run_command" | "git" | "generate_image" | "view_image";

export interface ToolCtx {
  threadId: string;
  turnId: string;
  roots: Roots;
  versions: Map<string, string>;
  timeoutSec: number;
  godot: string | null;
  spritesModel: string;
  isBusy: (threadId: string) => boolean;
  ownerName: (threadId: string) => string;
  onOutput(chunk: string): void;
  setRunId(id: string | null): void;
  /** Data URLs of the project's global art style. Sent with every generate_image call. */
  style?: string[];
}

export interface ToolResult { ok: boolean; output: string; image?: string; /** Image the model itself gets to look at. */ see?: string }

const ty = (type: string, nullable = false) => ({ type: nullable ? [type, "null"] : type });
const fn = (name: ToolName, description: string, properties: Record<string, unknown>) => ({
  type: "function",
  name,
  description,
  strict: true,
  parameters: { type: "object", properties, required: Object.keys(properties), additionalProperties: false },
});

export const TOOL_DEFS: unknown[] = [
  fn("list_files", 'Lista archivos. path "" = raíz del juego, "@studio/" = raíz del estudio.', { path: ty("string"), recursive: ty("boolean") }),
  fn("read_file", "Lee un archivo de texto.", { path: ty("string") }),
  fn("search_files", "Busca texto (sin distinguir mayúsculas) en los archivos bajo una ruta.", { path: ty("string"), query: ty("string") }),
  fn("write_file", "Crea o reemplaza un archivo completo. Si existe, léelo antes.", { path: ty("string"), content: ty("string") }),
  fn("edit_file", "Reemplaza texto en un archivo (debe leerse antes). old debe aparecer una sola vez salvo replace_all.", {
    path: ty("string"), old: ty("string"), new: ty("string"), replace_all: ty("boolean"),
  }),
  fn("delete_file", "Borra un archivo o una carpeta vacía.", { path: ty("string") }),
  fn("run_command", "Ejecuta un comando de shell (godot, git, npm…). cwd por defecto: raíz del juego.", {
    command: ty("string"), cwd: ty("string", true), timeout_secs: ty("integer", true),
  }),
  fn("git", "Operaciones git sobre el repositorio del juego o del estudio.", {
    repo: { type: "string", enum: ["game", "studio"] },
    action: { type: "string", enum: ["status", "diff", "commit", "pull", "push"] },
    message: ty("string", true),
  }),
  fn("view_image", "Mira una imagen (PNG, JPG, WebP) del proyecto: referencias, capturas o renders de un modelo 3D.", { path: ty("string") }),
  fn("generate_image", "Genera una imagen PNG y la guarda en el proyecto. Si el proyecto tiene estilo de arte global, esas imágenes se adjuntan solas: el prompt describe el sujeto, la pose y el encuadre, sin nombrar un estilo genérico.", {
    prompt: ty("string"), path: ty("string", true), size: { type: "string", enum: ["1024x1024", "1024x1536", "1536x1024"] },
  }),
];

const text = (v: unknown) => (typeof v === "string" ? v : "");
const bool = (v: unknown) => v === true;
const fail = (output: string): ToolResult => ({ ok: false, output });
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

function claimOrFail(ctx: ToolCtx, path: string): ToolResult | null {
  const owner = claim(path, ctx.threadId, ctx.isBusy);
  return owner ? fail(`Archivo en uso por el agente «${ctx.ownerName(owner)}» en otro chat; espera o trabaja en otro archivo`) : null;
}

const READ_FIRST = "Lee el archivo antes de modificarlo";

async function gitTool(ctx: ToolCtx, args: Record<string, unknown>): Promise<ToolResult> {
  const repo = args.repo === "studio" ? ctx.roots.studio : ctx.roots.game;
  if (!repo) return fail(args.repo === "studio" ? "No hay repositorio de estudio configurado" : "No hay juego abierto");
  try {
    switch (args.action) {
      case "status": {
        const s = await gitService.status(repo);
        if (!s) return fail("No es un repositorio git");
        const head = `rama ${s.branch ?? "(desconectada)"}${s.upstream ? ` ↔ ${s.upstream}` : ""} (+${s.ahead}/-${s.behind})`;
        return { ok: true, output: [head, ...s.files.map((f) => `${f.index}${f.worktree} ${f.path}`)].join("\n") };
      }
      case "diff": {
        const s = await gitService.status(repo);
        const parts: string[] = [];
        for (const f of s?.files ?? []) {
          parts.push(await gitService.diff(repo, f.path, f.staged && !f.unstaged, f.untracked));
          if (parts.join("\n").length > MAX_OUTPUT) break;
        }
        return { ok: true, output: truncate(parts.join("\n") || "(sin cambios)") };
      }
      case "commit": {
        const s = await gitService.status(repo);
        if (!s?.files.length) return fail("No hay cambios que confirmar");
        await gitService.stage(repo, s.files.map((f) => f.path));
        await gitService.commit(repo, text(args.message).trim() || "Cambios del agente");
        return { ok: true, output: "ok" };
      }
      case "pull":
      case "push":
        return { ok: true, output: truncate((await (args.action === "pull" ? gitService.pull(repo) : gitService.push(repo))) || "ok") };
      default:
        return fail("Acción git no válida");
    }
  } catch (e) {
    const m = msg(e);
    if (/auth|credential|denied|403|401|terminal prompts/i.test(m) && (args.action === "pull" || args.action === "push"))
      return fail("Necesita credenciales: haz push/pull desde la barra lateral");
    return fail(m);
  }
}

async function runCommand(ctx: ToolCtx, args: Record<string, unknown>): Promise<ToolResult> {
  const runId = uid();
  const secs = typeof args.timeout_secs === "number" ? args.timeout_secs : ctx.timeoutSec;
  ctx.setRunId(runId);
  try {
    const r = await exec.run(ctx.roots, text(args.cwd), text(args.command), secs, runId, ctx.godot, ctx.onOutput);
    const head = r.killed ? "cancelado" : r.timed_out ? "timeout" : `exit ${r.code ?? "?"}`;
    return { ok: !r.killed && !r.timed_out && r.code === 0, output: truncate(`${head}\n${r.output}`) };
  } catch (e) {
    return fail(msg(e));
  } finally {
    ctx.setRunId(null);
  }
}

async function generateImage(ctx: ToolCtx, args: Record<string, unknown>): Promise<ToolResult> {
  const asked = text(args.prompt);
  const path = text(args.path).trim() || defaultImagePath(asked, Date.now());
  const denied = claimOrFail(ctx, path);
  if (denied) return denied;
  const style = (ctx.style ?? []).slice(0, 10);
  const prompt = style.length
    ? `Las imágenes adjuntas son el único estilo de arte. Iguala su línea, paleta, sombreado, proporciones y acabado. No cambies a un estilo genérico. Sujeto, pose y encuadre: ${asked}`
    : asked;
  const b64 = await openai.image(ctx.spritesModel, prompt, text(args.size) || "1024x1024", style);
  await fs.writeBase64(ctx.roots, path, b64, "");
  return { ok: true, output: `guardado en ${path}`, image: `data:image/png;base64,${b64}` };
}

/** Executes one tool call. Never throws: every failure becomes `{ ok: false, output }` for the model. */
export async function runTool(ctx: ToolCtx, name: ToolName, args: Record<string, unknown>): Promise<ToolResult> {
  const path = text(args.path);
  try {
    switch (name) {
      case "list_files": {
        if (bool(args.recursive)) return { ok: true, output: truncate((await fs.tree(ctx.roots, path, 500)).join("\n") || "(vacío)") };
        const list = await fs.list(ctx.roots, path);
        return { ok: true, output: truncate(list.map((e) => e.path + (e.dir ? "/" : "")).join("\n") || "(vacío)") };
      }
      case "read_file": {
        const r = await fs.read(ctx.roots, path);
        ctx.versions.set(path, r.version);
        return { ok: true, output: truncate(r.text, MAX_READ) };
      }
      case "search_files":
        return { ok: true, output: truncate(formatHits(await fs.search(ctx.roots, path, text(args.query), 200))) };
      case "write_file": {
        const denied = claimOrFail(ctx, path);
        if (denied) return denied;
        const content = text(args.content);
        try {
          ctx.versions.set(path, await fs.write(ctx.roots, path, content, ctx.versions.get(path) ?? ""));
        } catch (e) {
          return fail(!ctx.versions.has(path) && msg(e) === "El archivo ya existe" ? READ_FIRST : msg(e));
        }
        return { ok: true, output: `ok (${new TextEncoder().encode(content).length} bytes)` };
      }
      case "edit_file": {
        const denied = claimOrFail(ctx, path);
        if (denied) return denied;
        const v = ctx.versions.get(path);
        if (!v) return fail(READ_FIRST);
        ctx.versions.set(path, await fs.edit(ctx.roots, path, text(args.old), text(args.new), bool(args.replace_all), v));
        return { ok: true, output: "ok" };
      }
      case "delete_file": {
        const denied = claimOrFail(ctx, path);
        if (denied) return denied;
        // Directories (empty only) carry no version; files are checked when read before.
        await fs.remove(ctx.roots, path, ctx.versions.get(path));
        ctx.versions.delete(path);
        return { ok: true, output: "ok" };
      }
      case "run_command":
        return await runCommand(ctx, args);
      case "git":
        return await gitTool(ctx, args);
      case "view_image": {
        const url = `data:${mimeFor(path)};base64,${await fs.readBase64(ctx.roots, path)}`;
        if (!url.startsWith("data:image/")) return fail("No es una imagen");
        return { ok: true, output: path, image: url, see: url };
      }
      case "generate_image":
        return await generateImage(ctx, args);
      default:
        return fail(`Herramienta desconocida: ${String(name)}`);
    }
  } catch (e) {
    return fail(truncate(msg(e)));
  }
}
