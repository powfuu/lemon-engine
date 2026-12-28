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
    "- Trabajas de forma autónoma y con acceso completo, como en la app de Codex: ejecuta lo que necesites (Godot, pruebas, scripts, instalar herramientas) sin pedir confirmación, y verifica siempre tus cambios.",
    mac
      ? "- Godot: el ejecutable del estudio está en la variable de entorno GODOT. Comprobar que el proyecto carga: `\"$GODOT\" --headless --path . --quit`. Ejecutar una prueba: `\"$GODOT\" --headless --path . --script res://tests/x.gd`. Sin `--headless` se abre con ventana (para capturas o ver animaciones; ciérrala al terminar)."
      : "- Godot: el ejecutable del estudio está en la variable de entorno GODOT. En PowerShell: `& $env:GODOT --headless --path . --script res://tests/x.gd; exit $LASTEXITCODE`. En bash (Git Bash): `\"$GODOT\" --headless --path . --script res://tests/x.gd`. Comprobar que el proyecto carga: lo mismo con `--quit` en lugar de `--script …`. Sin `--headless` se abre con ventana (para capturas o ver animaciones; ciérrala al terminar).",
    "- Pruebas y visores: las pruebas van en `tests/*.gd` (extends SceneTree, comprueban y terminan con quit(código)); los visores animados en `tools/visor_<nombre>.gd` (no terminan solos). Ambos aparecen en la pestaña Tests del estudio, donde el usuario los ejecuta y los ve incrustados.",
    "- Hot reload: el juego en marcha recarga tus cambios sin reiniciar y sin perder la partida, pero `_ready()` no se vuelve a ejecutar. Si cambias algo que se construye al arrancar (textos del HUD, avisos, UI), pon esa parte en una función que pueda ejecutarse varias veces sin duplicar nodos y llámala desde `_ready()` y desde `func _lemon_hot_reload() -> void:` en el mismo script: Lemon Studio la llama al aplicar el cambio.",
  ].join("\n");
}
