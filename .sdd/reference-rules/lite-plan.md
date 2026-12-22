# SDD-Lite Plan: reference-rules

> **Workflow**: SDD-Lite. Two tabs in the agent rules dialog, shipped written rules, and project reference files the agent receives on every message.

## Goal

En Reglas del agente hay dos pestañas: las reglas escritas (las de ahora, con el texto incluido en el programa más estricto) y las referencias, donde se sueltan arte y sonido por categoría para que el agente se guíe de esos archivos al crear sprites o sonidos.

## Scope

In scope:
- Catálogo fijo de 12 categorías en código: `player`, `enemies`, `npcs`, `tiles`, `backgrounds`, `props`, `ui`, `vfx`, `textures`, `sfx`, `music`, `voice`.
- Segunda pestaña en `AgentConfigDialog`: check por categoría, drag and drop y selector de archivos. Los archivos se copian a `<proyecto>/.lemon/references/<id>/`.
- El check y la lista de nombres se guardan en `.lemon/agent.json` (`references`). Sin base de datos.
- `renderRules` añade, en cada mensaje, la instrucción y las rutas de las categorías encendidas que tengan archivos. `chatStore` no cambia.
- Reescribir el texto de los presets existentes (mismos ids) para que una instalación nueva los traiga así. No se toca la biblioteca personal `lemon.rules`.

Non-scope (explicitly excluded — do NOT touch in this change):
- Crear categorías con nombre libre.
- Adjuntar los bytes de las referencias al modelo.
- Generación de audio nueva, ni cambios en `generate_image`.
- Borrar o reescribir «Mis reglas».
- Hot reload, QR móvil, compositor.

## Acceptance Criteria

- **reference-rules-AC-1**: `parseConfig` de un `agent.json` viejo (sin `references`) devuelve las 12 categorías apagadas y sin archivos, y conserva presets, notas y rutas protegidas.
- **reference-rules-AC-2**: `renderRules` incluye la ruta `.lemon/references/enemies/…` y la instrucción de enemigos solo si esa categoría está encendida y tiene archivos. Si está apagada, no menciona enemigos.
- **reference-rules-AC-3**: Los ids de preset siguen siendo `aaa-steam`, `preserve-design`, `anime`, `dark-fantasy`, `godot4`, `qa`, `performance`, `safety`. Cada uno tiene al menos 6 reglas. `preserve-design` y `anime` dicen que, si hay referencias activas de esa pieza, el estilo sale de esos archivos y no se inventa otro.
- **reference-rules-AC-4**: El nombre de archivo copiado rechaza rutas (`../`, separadores) y se queda solo con el nombre seguro dentro de `.lemon/references/<id>/`.

## Test Plan

AC-tagged tests (en `src/features/agentConfig/config.test.ts`):
- `reference-rules-AC-1`: parse de JSON sin `references` — 12 categorías, `enabled: false`, `files: []`, presets intactos.
- `reference-rules-AC-2`: `renderRules` con `enemies` on y un png — contiene la ruta y «enemig»; con `enabled: false` no contiene esa ruta.
- `reference-rules-AC-3`: ids estables, longitud mínima, y el texto de `preserve-design` y `anime` menciona las referencias activas.
- `reference-rules-AC-4`: `referenceFilePath("enemies", "../a/slime.png")` es `.lemon/references/enemies/slime.png`.

Additional targeted tests:
- El test actual de presets completos sigue pasando.

Manual checks:
- Abrir Reglas del agente: pestaña «Escritas» igual que ahora; pestaña «Referencias» con las 12 categorías.
- Soltar un png en Enemigos, activar el check, guardar, pedir un sprite: el mensaje de reglas (no hace falta leer el modelo) incluye esa ruta. Se comprueba por el archivo `.lemon/agent.json` y la función `renderRules`, no con un modelo real.

Not testing (with reason):
- El píxel del diálogo y el drag real en la ventana Tauri — la copia usa `fs.writeBase64`, que ya existe; el comportamiento nuevo está en la ruta y en `renderRules`.
- Cobertura de UI al 90% — no hay runner de componentes.

## Implementation Plan

1. Tests rojos en `config.test.ts` para AC-1..4 (`referenceFilePath` aún no existe).
2. `config.ts`: `REFERENCE_CATEGORIES`, campo `references` en `AgentConfig` y `DEFAULT_CONFIG`, `parseConfig`, `referenceFilePath`, sección en `renderRules`. Reescribir el texto de los 8 presets (mismos ids, ≥6 reglas, guía de referencias en `preserve-design` y `anime`).
3. Tests verdes.
4. `AgentConfigDialog.tsx`: dos pestañas. «Referencias» lista categorías con check, zona de drop (`dropZone` de `transfers.ts`) y botón de archivo. Lee el archivo en el navegador, lo escribe con `fs.writeBase64` en la ruta de `referenceFilePath`, y guarda el nombre en `cfg.references` al pulsar Guardar (el mismo guardado de siempre).
5. Pasar `node --test src/features/agentConfig/config.test.ts` y `npx tsc --noEmit`.

## Risks / Edge Cases

- Un `agent.json` ya guardado no tiene `references`. `parseConfig` rellena el catálogo; no se pierden presets.
- Nombres duplicados al soltar dos veces el mismo archivo: se sobrescribe el archivo y la lista no repite el nombre.
- Categoría encendida sin archivos: no entra en el prompt (no hay nada que copiar). El check igual se guarda.
- Archivos que no son imagen ni audio se aceptan igual (el usuario pidió adjuntar referencias). No se valida el codec.
- `.lemon/` puede no ser `res://`. El prompt usa la ruta de proyecto `.lemon/references/…`, no `res://`.

## Assumptions

Confirmadas por el usuario:
- Catálogo fijo de 12 categorías. Sin categorías propias.
- Copia al proyecto, check en `agent.json`. Instalación nueva trae las reglas escritas; las referencias nacen vacías.
- El agente recibe rutas e instrucciones, no los bytes.
- Se mejoran los presets incluidos. No se borran «Mis reglas».

---

## Result

### AC Verification

| AC | Status | Evidence |
|----|--------|----------|
| reference-rules-AC-1 | PASS | `config.test.ts:81` tag `reference-rules-AC-1`. `node --test` pass: old JSON keeps presets/notes/protected and returns 12 categories off with `files: []`. |
| reference-rules-AC-2 | PASS | `config.test.ts:94` tag `reference-rules-AC-2`. On + `slime.png` includes `.lemon/references/enemies/slime.png` and `enemig`. Off, or on with no files, omits that path. |
| reference-rules-AC-3 | PASS | `config.test.ts:108` tag `reference-rules-AC-3`. Eight preset ids unchanged, each ≥6 rules. `preserve-design` and `anime` contain "referencias activas", "el estilo sale de esos archivos", "no se inventa otro". |
| reference-rules-AC-4 | PASS | `config.test.ts:120` tag `reference-rules-AC-4`. `referenceFilePath("enemies", "../a/slime.png")` is `.lemon/references/enemies/slime.png`. |

### Tests

Ran:
- `node --test src/features/agentConfig/config.test.ts` — 11 pass, 0 fail (RED first: missing export `referenceFilePath`, then GREEN).
- `npx tsc --noEmit` — exit 0.
- `npm run build` (`tsc -b && vite build`) — exit 0.

Not run (with reason):
- Dialog pixel and real drag in the Tauri window — copy uses existing `fs.writeBase64`. New behavior is covered by `referenceFilePath` and `renderRules`.
- Coverage 90% — no Jest/Vitest coverage on these files. node:test does not emit a per-file coverage report. Gate skipped.

### Notes

- Restablecer keeps the current `references` list and does not delete copied files. It still resets written presets and protected paths.
- Dropping a file copies it immediately and turns that category on. The name list is written to `.lemon/agent.json` only when the user presses Guardar.
- Personal library `lemon.rules` was not modified.
