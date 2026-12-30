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
    [
      "- Generar o redibujar imágenes con las referencias de estilo del proyecto: `\"$LEMON_TOOLS\" lemon-image --prompt \"…\" --out ruta.png [--edit actual.png] [--size 1536x1024]` (en PowerShell: `& $env:LEMON_TOOLS lemon-image …`; necesita la API key de OpenAI en Ajustes). Con Codex también puedes usar su generador de imágenes integrado (se guardan en `~/.codex/generated_images/`).",
      "- Resultado con vista previa (como en la app de Codex): en cada turno tienes una carpeta propia, fuera del proyecto, en la variable de entorno LEMON_PREVIEW. OBLIGATORIO: siempre que cambies algo del juego (arte, animaciones, escenas, lógica, UI, niveles), al terminar deja ahí la evidencia de cómo quedó, para que el usuario lo vea sin reiniciar el juego: un VÍDEO si hay movimiento, animación o comportamiento; una IMAGEN PNG si es algo estático. Graba la escena afectada ya con tus cambios (cárgala directamente en el script de vista previa, colocando la cámara donde se vea el cambio). El estudio lo enseña como «Resultado del agente» con un botón «Implementar». Para ir rápido: 90–150 fotogramas bastan.",
      `  · Vídeo (lo preferido para animaciones): graba con Godot fotogramas PNG en una subcarpeta y el estudio los convierte en \`<subcarpeta>.mp4\` al acabar tu turno: ${mac ? "`\"$GODOT\" --path . --script \"$LEMON_PREVIEW/preview.gd\" --write-movie \"$LEMON_PREVIEW/anim/frame.png\" --fixed-fps 30 --quit-after 150 --resolution 1920x1080`" : "`& $env:GODOT --path . --script \"$env:LEMON_PREVIEW/preview.gd\" --write-movie \"$env:LEMON_PREVIEW/anim/frame.png\" --fixed-fps 30 --quit-after 150 --resolution 1920x1080`"} (sin \`--headless\`; 150 fotogramas = 5 s)${mac ? "" : "; en bash es lo mismo con \`\"$GODOT\"\` y \`\"$LEMON_PREVIEW\"\`"}. El script de vista previa (\`extends SceneTree\`) puede vivir en la propia carpeta: monta en \`_initialize()\` lo que quieras enseñar (la escena del juego, el enemigo haciendo sus ataques, el sprite animándose) y anímalo en bucle. Si ya tienes un .mp4 o .webm, déjalo directamente en la carpeta.`,
      "  · Imágenes: PNG en la raíz de la carpeta (hojas de sprites, comparativas, capturas), a resolución nativa: nunca las reduzcas ni las guardes como JPG de baja calidad. Para capturas del juego usa `get_viewport().get_texture().get_image().save_png(...)` o el primer fotograma de Movie Maker; para sprites pequeños añade también una versión ampliada ×4 con filtro nearest (`Image.resize(w*4, h*4, Image.INTERPOLATE_NEAREST)`) para que se vea nítida.",
      "  · Assets nuevos que propones (sprites, texturas, sonidos, escenas): no los metas aún en el proyecto; ponlos en `files/<ruta dentro del proyecto>` de esa carpeta (p. ej. `files/art/enemigos/lancero.png`). «Importar al proyecto» los copia a esa ruta. Para enseñarlos en el vídeo antes de importarlos, cárgalos desde su ruta absoluta (`Image.load_from_file` + `ImageTexture.create_from_image`).",
      "  · Los cambios de código que pida el usuario sí van directamente al proyecto, como siempre.",
    ].join("\n"),
    "- Godot de agentes en cola: como mucho unos pocos Godot de agentes corren a la vez; si no hay hueco, el tuyo espera su turno (verás «[Lemon] … espera su turno») y luego se ejecuta solo. No lances muchos en paralelo, y cierra los que abras con ventana. Sus ventanas se abren detrás para no quitarle el foco al usuario.",
    "- Pruebas y visores: las pruebas van en `tests/*.gd` (extends SceneTree, comprueban y terminan con quit(código)); los visores animados en `tools/visor_<nombre>.gd` (no terminan solos). Ambos aparecen en la pestaña Tests del estudio, donde el usuario los ejecuta y los ve incrustados.",
    "- Hot reload: el juego en marcha recarga tus cambios sin reiniciar y sin perder la partida, pero `_ready()` no se vuelve a ejecutar. Si cambias algo que se construye al arrancar (textos del HUD, avisos, UI), pon esa parte en una función que pueda ejecutarse varias veces sin duplicar nodos y llámala desde `_ready()` y desde `func _lemon_hot_reload() -> void:` en el mismo script: Lemon Studio la llama al aplicar el cambio.",
  ].join("\n");
}
