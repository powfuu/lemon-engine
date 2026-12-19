# SDD-Lite: lemon-game-studio

## Goal
Lemon Motor se convierte en estudio de juego: viewport con controles profesionales, juego integrado en la ventana (modo extra en macOS y Windows), y navegador de assets + editor de animaciones en vivo.

## Scope
- Viewport: pantalla completa (F11/Esc), resoluciones (proyecto, 720p, 1080p, móvil vertical), escala (ajustar/1x/2x), pausa, avanzar fotograma, captura a `screenshots/`.
- Modos de juego: Web | Ventana (actual, respaldo) | Integrado (nuevo; macOS vía `--embedded` + CALayerHost; Windows = SetParent existente).
- Navegador de assets: categorías automáticas (Sprites, Animaciones, Fondos, Tilesets, UI, Audio), búsqueda, miniaturas, tamaño, "usado en".
- Editor de animaciones (SpriteFrames en .tres/.tscn): reproducir, paso a paso, FPS, bucle, zoom, onion skin, reordenar/quitar fotogramas, duración por fotograma, crear desde spritesheet por rejilla; guarda y recarga el juego en vivo.

## Non-scope
- AnimationPlayer (pistas de propiedades), editor de tilemaps, edición de píxeles. Fase siguiente.
- Inyectar input por el protocolo `embed:event` (se reutiliza el reenvío UDP del bridge).

## Acceptance Criteria
- lemon-game-studio-AC-1: presets de resolución y escala calculan el rectángulo del juego (fit/1x/2x, letterbox centrado).
- lemon-game-studio-AC-2: comandos del bridge (pause, step, screenshot, resolution) se serializan y el bridge los atiende.
- lemon-game-studio-AC-3: `assets_index` clasifica archivos por categoría, lee dimensiones de imagen y encuentra usos `res://`.
- lemon-game-studio-AC-4: parser/escritor de SpriteFrames ida y vuelta (.tres y sub_resource de .tscn) sin perder datos.
- lemon-game-studio-AC-5: cortador de spritesheet por rejilla genera regiones/AtlasTexture correctas.
- lemon-game-studio-AC-6: códec Variant de Godot + framing del depurador remoto (ida y vuelta; responde `continue` a `debug_enter`; extrae `game_view:set_context_id`).
- lemon-game-studio-AC-7: la UI expone controles del viewport, selector Web/Ventana/Integrado, navegador de assets y editor de animaciones (test grep).

## Test Plan
1. TS (node:test): viewport.test.ts (AC-1, AC-2), spriteFrames.test.ts (AC-4, AC-5), studio-ui.test.ts (AC-7).
2. Rust: assets.rs tests (AC-3), debugger/variant tests (AC-6).
3. Manual: Vigilia en Integrado (macOS), pausa/captura, abrir animación, cambiar FPS y ver el juego actualizado.
4. Omitido: Windows Integrado real (CI), Retina/escala en monitores mixtos.

## Implementation Plan
1. Bridge v2 + comandos Rust (`godot_command`): pause/step/screenshot/resolution; helper TS de presets/escala.
2. Barra del viewport: pantalla completa, resolución, escala, pausa/paso, captura, selector Web | Ventana | Integrado.
3. Rust `assets_index` (clasificación, dimensiones PNG/JPG/WebP/SVG, usos `res://`).
4. TS SpriteFrames: parser/escritor .tres/.tscn + cortador de rejilla.
5. UI: Navegador de assets (doc central) + Editor de animaciones (canvas, onion skin, timeline, guardar → recarga en vivo).
6. Integrado macOS: servidor TCP de depurador + códec Variant, lanzar `--embedded --remote-debug`, CALayerHost (objc2) en la ventana sobre el viewport; fallback a Ventana si falla.
7. Tests, typecheck, cargo test, build, lanzar.

## Risks / Edge Cases
- API privada de macOS (CALayerHost/CAContext): puede romperse en futuras versiones → fallback automático a modo Ventana.
- Errores de script con depurador remoto pausan el juego → responder `continue` automáticamente y mostrar el error en Consola.
- .tscn con SpriteFrames embebidos complejos → escritor conservador (solo reescribe el bloque del recurso).

### Assumptions
- Integrado es un modo extra; Ventana queda como respaldo (indicado por el usuario).
- Escala/resolución se aplican en el juego vía bridge (content_scale / window size), no se cambia project.godot.
- Capturas en `screenshots/` del proyecto.

## Result

### AC Verification
| AC | Status | Evidence |
|----|--------|----------|
| AC-1 | PASS | src/features/godot/viewport.test.ts (fitRect/presets) |
| AC-2 | PASS | viewport.test.ts (command payloads) |
| AC-3 | PASS | src-tauri/src/commands/assets.rs `classifies_sizes_and_usages` |
| AC-4 | PASS | src/features/studio/spriteFrames.test.ts (.tres/.tscn round-trip) |
| AC-5 | PASS | spriteFrames.test.ts (sliceGrid, addSheetAnimation) |
| AC-6 | PASS | src-tauri/src/godot/variant.rs (3 tests) |
| AC-7 | PASS | src/app/studio.test.ts |

### Tests
Ran: tsc clean, npm test 47/47, cargo test 75/75, debug build OK.
Not run: real Integrado session on macOS (needs Godot 4.4+ game run), Windows build (CI).

### Notes
- Windows: both native modes already reparent Godot into the window (SetParent); Integrado = same.
- macOS Integrado: `--embedded --remote-debug`, CALayerHost on the WKWebView layer, input via UDP bridge. No auto-fallback to Ventana yet.
- variant.rs written with its tests in one pass (no separate RED run).
- Extra fixes during the change: Enter sends chat message, account links to create OpenAI key / Discord bot, native game window no longer drops behind on short blurs (600 ms debounce + 1 s re-sync).
