export interface EnvInfo {
  gameName?: string;
  gameSlug?: string;
  studio?: boolean;
}

/** Environment block appended to every agent's instructions. */
export function envBlock(info: EnvInfo = {}): string {
  const mac = typeof navigator !== "undefined" && navigator.userAgent.includes("Mac");
  const os = mac ? "macOS (shell zsh)" : "Windows (shell PowerShell)";
  return [
    "## Entorno",
    `- Sistema: ${os}.`,
    info.gameName ? `- Juego abierto: ${info.gameName}${info.gameSlug ? ` (slug ${info.gameSlug})` : ""}.` : "- No hay juego abierto.",
    "- Rutas: relativas a la raíz del juego (p. ej. `scenes/player.gd`); con el prefijo `@studio/` son relativas al repositorio del estudio (p. ej. `@studio/games/<slug>/sections/bugs/b12.md`). No uses rutas absolutas ni `..`.",
    info.studio
      ? "- Repositorio del estudio: `@studio/sections/<sección>` (global) y `@studio/games/<slug>/sections/<sección>` (del juego), `@studio/agents.json`."
      : "- Sin repositorio de estudio configurado.",
    "- Trabajas de forma autónoma: usa las herramientas, verifica tus cambios (p. ej. `$GODOT --headless --path . --quit`) y no pidas confirmación.",
    "- El ejecutable de Godot está disponible en `run_command` como variable de entorno GODOT (`$GODOT`, o `$env:GODOT` en PowerShell).",
    "- Hot reload: el juego en marcha recarga tus cambios sin reiniciar y sin perder la partida, pero `_ready()` no se vuelve a ejecutar. Si cambias algo que se construye al arrancar (textos del HUD, avisos, UI), pon esa parte en una función que pueda ejecutarse varias veces sin duplicar nodos y llámala desde `_ready()` y desde `func _lemon_hot_reload() -> void:` en el mismo script: Lemon Studio la llama al aplicar el cambio.",
  ].join("\n");
}
