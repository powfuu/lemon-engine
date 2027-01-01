# lemon-3d-studio — Pestaña 3D: modelado por código con IA sobre Blender

## Goal
Crear, ver, corregir e implementar en Godot personajes, props y entornos 3D que la IA elegida (ChatGPT, Claude o API) modela escribiendo código, con Blender como motor invisible.

## Cómo funciona
- Cada modelo es código: `models3d/<slug>/model.py` (+ `params.json`, `refs/`). Es reproducible, va en git y se puede reutilizar entre personajes.
- `lemon3d`: librería Python propia sobre `bpy` (el «Character Engine»). La IA la usa en lugar de improvisar Blender; `bpy` sigue disponible para lo que no cubra.
- `"$LEMON_TOOLS" lemon-3d build|render|sheet|check <slug>`: el mismo comando para los tres motores y para la interfaz. Devuelve un informe JSON corto (menos tokens) y rutas de imágenes que la IA mira para corregirse.
- Los resultados van a `.lemon/3d/<slug>/` (caché). Al juego solo llega lo que se implementa.

## Scope
- Instalar/detectar Blender 5.2.6 LTS (macOS Apple Silicon, Windows x64/arm64); acepta uno ya instalado (>= 4.5).
- Personajes: altura, proporciones, cara/pelo/ropa por piezas, cel shading con contorno, esqueleto humanoide, pesos, animaciones base, validación, comparación con referencia, vista 360.
- Props y entornos: formas, torno, extrusión, booleanas, biseles, dispersión, piezas modulares, colisiones.
- Salida: `.glb` + escena de Godot, y spritesheet + SpriteFrames `.tres`.
- Pestaña 3D: lista de modelos, visor 3D, código, parámetros, referencias, informe, renders, sprites y chat.

## Non-scope
- Motor 3D propio; edición manual de vértices; escultura; simulación de tela o pelo; retopología de mallas externas; Mac Intel (Blender 5.x ya no lo soporta: usaría un Blender 4.5 propio).

## Acceptance Criteria
- lemon-3d-studio-AC-1: Blender se detecta o se instala desde blender.org verificando SHA-256; una descarga alterada se descarta.
- lemon-3d-studio-AC-2: `lemon-3d build` ejecuta el modelo sin ventana, con límite de tiempo y cancelable, y devuelve un informe JSON; un error de Python llega con archivo y línea del modelo.
- lemon-3d-studio-AC-3: un personaje de ejemplo respeta la altura pedida (±1 %), tiene esqueleto, pesos y animaciones, y se exporta a `.glb` válido.
- lemon-3d-studio-AC-4: la validación detecta proporciones fuera de rango, asimetrías, geometría rota, vértices sin peso y exceso de polígonos.
- lemon-3d-studio-AC-5: los tres motores reciben las mismas instrucciones y herramientas 3D en los chats de un modelo.
- lemon-3d-studio-AC-6: cambiar un parámetro regenera el modelo sin usar la IA.
- lemon-3d-studio-AC-7: «Implementar» deja en el proyecto el `.glb` con su escena, o la spritesheet con su SpriteFrames, y Godot los carga sin errores; nunca sobrescribe sin confirmación.
- lemon-3d-studio-AC-8: la pestaña 3D muestra modelo, animaciones, código, parámetros, referencias, informe y renders.
- lemon-3d-studio-AC-9: modificar parte del propio asset (modelo 3D, modelo de la pestaña o imagen): conserva piezas, esqueleto, animaciones y texturas, y el original no cambia.
- lemon-3d-studio-AC-10: referencias y piezas elegibles entre los assets del proyecto; esfuerzo, modelo y rapidez iguales que en el chat.
- lemon-3d-studio-AC-11: cada modelo tiene su chat dentro de la pestaña 3D y no aparece entre los chats del asistente.
- lemon-3d-studio-AC-12: una imagen o lámina da un único modelo 3D completo (nunca orientaciones separadas); propiedades y chat se ven juntos.
- lemon-3d-studio-AC-13: acabado detallado por defecto: piezas propias de ropa y armadura, comparación con cada vista de la lámina, avisos de calidad e instrucciones ya incluidas en el encargo.
- lemon-3d-studio-AC-14: un .blend, .glb, .fbx u .obj sirve de referencia libre: la IA lo ve con sus materiales originales (`lemon-3d look`) y puede compararse con él.
- lemon-3d-studio-AC-15: una persona 3D de referencia se usa como cuerpo y cara reales (`body_from`): conserva malla y pintura, recibe esqueleto y la ropa se ajusta a ella.
- lemon-3d-studio-AC-16: las mallas salen en cuadriláteros limpios, con pliegues y arrugas esculpidos, y cada construcción enseña la malla en gris (`mesh.png`) y avisa de astillas y facetas.

## Test Plan
- Rust: suma SHA-256, argumentos del runner, traducción de errores, rutas confinadas (AC-1, AC-2).
- Python dentro de Blender real: personaje y prop de ejemplo, validación con casos rotos (AC-3, AC-4).
- TS: instrucciones por motor, parámetros, destinos de implementación, UI (AC-5 a AC-8).
- Real: crear, exportar y cargar en Godot un personaje y un prop.
- No probado aquí: Windows (solo CI).

## Implementation Plan
1. Rust: instalador/detección de Blender, runner y subcomando `lemon-3d`; variables para Codex y Claude.
2. `lemon3d` base: escena, formas, materiales cel shading, cámaras/renders, validación, exportación.
3. `lemon3d` personajes: cuerpo, pelo, ropa, esqueleto, pesos, animaciones, referencia, spritesheets.
4. Agente «Modelado 3D» para los tres motores, con flujo construir → mirar → corregir, y chat por modelo.
5. Pestaña 3D: lista, visor GLB (three.js), código, parámetros, referencias, informe, renders.
6. Implementar en Godot: `.glb` + `.tscn` con colisión, y spritesheet + `.tres`.
7. Verificación real con Blender y Godot, tests, build.

## Risks / Assumptions
- Realista: por código salen muy bien props, entornos modulares y personajes estilizados cel shading; una cara anime de nivel ilustración necesitará varias iteraciones con referencias.
- Dependencia nueva: `three` (visor GLB; no hay alternativa nativa).
- Blender ocupa ~350 MB de descarga y ~1 GB instalado; se instala al abrir Lemon Studio (macOS y Windows), igual que Godot (decisión del usuario).
- `model.py` es código que se ejecuta en el equipo, igual que los comandos que ya ejecutan los agentes.

## Result

### AC Verification
| AC | Status | Evidence |
|----|--------|----------|
| AC-1 | PASS | `versions_are_read_and_old_ones_rejected`, `each_computer_gets_its_blender`, `altered_download_is_discarded` |
| AC-2 | PASS | `args_are_headless…`, `slugs_cannot_escape…`, `errors_reach_the_agent…`; real: `blender_real_builds_explains_errors_and_stops` |
| AC-3 | PASS | `tests/run.py`: `character_has_height_skeleton…` (tolerancia ±1 %), `feet_stay_on_the_ground…` |
| AC-4 | PASS | `tests/run.py`: `validation_catches_broken_models`, `validation_catches_cloth…` |
| AC-5 | PASS | `spec.test.ts` (instrucciones Mac/Windows, imagen a la API), `env_and_stdin_and_tail` (LEMON_TOOLS en la API) |
| AC-6 | PASS | `spec.test.ts`, `params_apply_overrides_safely`; visto en navegador: 6 s |
| AC-7 | PASS | real: `blender_real_place_in_godot` (Godot 4.6.3 carga ambas escenas sin errores, sin sobrescribir) |
| AC-8 | PASS | `list_reports_sources…`, `spec.test.ts`; visto en navegador |
| AC-9 | PASS | `tests/run.py`: `modifying_keeps_the_original_asset`, `an_image_is_used…`; `spec.test.ts`; CLI + Godot: escenas sin errores, original idéntico |
| AC-10 | PASS | `spec.test.ts`: `project assets are offered once…`; `tests/run.py`: `project_assets_can_be_parts…`; visto en navegador (esfuerzo y rapidez llegan al chat) |
| AC-11 | PASS | `sessions.test.ts`; visto en navegador: chat en la pestaña, un chat antiguo se migra, sin selector de tarea ni sesiones |
| AC-12 | PASS | `tests/run.py`: `a_design_sheet_paints_one_solid_model`; `spec.test.ts`; probado con una lámina real de 5 vistas |
| AC-13 | PASS | `tests/run.py`: `detailed_outfit_…`, `a_sheet_grades_…`; `spec.test.ts`; Eva: 87 % frente, 81 % 3/4, 78 % perfil, 87 % espalda |
| AC-14 | PASS | `tests/run.py`: `a_blend_file_is_seen_…`; `spec.test.ts`; probado con un .blend real de 10 MB (22 s) |
| AC-15 | PASS | `tests/run.py`: `a_finished_person_becomes_the_body`; `spec.test.ts`; probado con el MFU real (Eva: 89 % de frente) |
| AC-16 | PASS | `tests/run.py`: `meshes_are_clean_quads_with_real_folds`, `splinters_and_facets_are_reported` |

### Tests
- Ran: `tsc`, `npm test` (147), `cargo test` (130), 2 reales con Blender y Godot, 10 de lemon3d en Blender, build debug, CLI del ejecutable.
- Not run: Windows (solo compila en CI), `blender_install` completo dentro de la app, un turno real de IA.

### Notes
- Coverage tooling not detected — 90% coverage gate skipped.
- `env_and_stdin_and_tail` fallaba antes de este cambio (usaba un Godot inexistente); corregido.
