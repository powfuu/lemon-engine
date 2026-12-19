// Comprueba las herramientas necesarias para Lemon Engine.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const win = process.platform === "win32";
const mac = process.platform === "darwin";

function run(cmd, args = ["--version"]) {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], shell: win }).trim().split("\n")[0];
  } catch {
    return null;
  }
}

const macGodot = [
  "/Applications/Godot.app/Contents/MacOS/Godot",
  join(homedir(), "Applications/Godot.app/Contents/MacOS/Godot"),
];
function godot() {
  for (const c of ["godot", "godot4"]) {
    const v = run(c);
    if (v) return v;
  }
  if (mac) for (const p of macGodot) if (existsSync(p)) return run(p) ?? p;
  return null;
}

const fixRust = win
  ? "Ejecuta setup.cmd (instala Rust con rustup) o descarga https://win.rustup.rs y reinicia la terminal."
  : "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y && source \"$HOME/.cargo/env\"";

const checks = [
  { name: "node", required: true, get: () => run("node"), ok: (v) => parseInt(v.replace(/\D*/, ""), 10) >= 22, fix: "Instala Node 22.18 o superior desde https://nodejs.org (o con nvm/fnm, sin sudo)." },
  { name: "npm", required: true, get: () => run("npm"), fix: "npm viene con Node: reinstala Node desde https://nodejs.org." },
  { name: "rustc", required: true, get: () => run("rustc"), fix: fixRust },
  { name: "cargo", required: true, get: () => run("cargo"), fix: fixRust },
  { name: "git", required: true, get: () => run("git"), fix: win ? "Instala Git desde https://git-scm.com/download/win." : "Ejecuta: xcode-select --install" },
  { name: "godot", required: false, get: godot, fix: "Opcional, necesario para el panel Juego: descarga Godot 4.3+ de https://godotengine.org/download y colócalo en " + (mac ? "/Applications o ~/Applications." : "el PATH como godot.exe.") + " Luego Editor > Manage Export Templates > Download y añade un preset de exportación Web llamado exactamente \"Web\"." },
];
if (win) checks.push({ name: "cl (MSVC)", required: false, get: () => (run("where", ["cl"]) ? "ok" : null), fix: "Opcional: instala 'Build Tools for Visual Studio' con la carga de trabajo C++ si Rust falla al enlazar." });

let missingRequired = false;
for (const c of checks) {
  const v = c.get();
  const good = v && (c.ok ? c.ok(v) : true);
  if (good) console.log(`✔ ${c.name}: ${v}`);
  else {
    const reason = v ? `versión no válida (${v})` : "no encontrado";
    console.log(`✘ ${c.name}: ${reason}${c.required ? "" : " (opcional)"}\n    Solución: ${c.fix}`);
    if (c.required) missingRequired = true;
  }
}
console.log(missingRequired ? "\nFaltan herramientas obligatorias." : "\nToolchain lista.");
process.exit(missingRequired ? 1 : 0);
