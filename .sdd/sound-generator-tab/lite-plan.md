# SDD-Lite Plan: sound-generator-tab

> **Workflow**: SDD-Lite — **forzado por decisión del usuario** pese a exceder 7 pasos (el usuario asume el riesgo de un "done" menos riguroso que Full SDD). Ver Assumptions.

## Goal

Añadir un tab "Sonidos": generador de música/sonidos con chat de IA dedicado por pista (el agente sintetiza el audio escribiendo/ejecutando scripts), librería con reproductor y forma de onda, edición por tramos, drag-and-drop a partes del juego y al agente, asignación a partes (menú/nivel/sfx…) y loop con puntos intro/cuerpo.

## Scope

In scope:
- Tab "Sonidos" fijado tras "3D" (patrón idéntico a models3d).
- Store `src/features/sound/sound.ts` (lista, selección, chat por pista, crear/regenerar, asignar, loop) espejo de `models3d.ts`.
- Chat codex dedicado por pista (rol nuevo `sonidos`), igual que `modelChat`.
- Vista `SoundView` + subcomponentes: librería, reproductor con waveform (wavesurfer.js + regions), panel "Partes", editor de tramo.
- Helpers de audio puros (`src/features/sound/audio.ts`): trim / fade / concat / volumen sobre samples + encode WAV (testables en node, sin AudioContext).
- Metadatos por pista en `.lemon/sounds/{slug}/sound.json` y mapa de partes en `.lemon/sounds/parts.json`.
- Asignar a parte: copia el audio a `assets/audio/{slug}.wav` y registra `parte → archivo` + flag/puntos de loop.
- DnD: arrastrar pista a una parte y arrastrar al agente (reutiliza `transfers.ts` / `toAgent`).
- Forma de onda **dependency-free**: Web Audio API (`decodeAudioData`) + canvas + selección por drag (el entorno no tiene red para instalar wavesurfer; el usuario autorizó "si no, hazlo sin esa dep").

Non-scope (excluido):
- Síntesis de audio en Rust / nuevos comandos Tauri (la IA genera; se usa `fs`/`project_files` existentes).
- Grabación por micrófono, efectos DSP avanzados (reverb/EQ), export a formatos distintos de WAV desde el editor determinista.
- Cableado automático del audio dentro del código del juego (lo hace el agente a petición; el tab solo registra la asignación).

## Acceptance Criteria

- **sound-generator-tab-AC-1**: `SOUND_DOC_KIND === "sound"` y `soundDir(slug) === ".lemon/sounds/{slug}"` (identidad/layout del tab; el registro en `uiStore` se verifica por build + manual, pues importar stores rompe el runner node por imports sin extensión).
- **sound-generator-tab-AC-2**: `soundSlug(name, existing)` produce un slug kebab-case único frente a los existentes.
- **sound-generator-tab-AC-3**: `parseMeta(json)` lee `{title, part?, loop?, file}` y `withLoop(meta,start,end)` fija `loop:{start,end}`; `withLoop(meta,null)` lo elimina.
- **sound-generator-tab-AC-4**: `trimSamples(samples, rate, from, to)` devuelve exactamente las muestras del tramo `[from,to)` en segundos; `encodeWav(samples, rate)` produce una cabecera WAV PCM16 válida (RIFF/WAVE/fmt /data y longitud correcta).
- **sound-generator-tab-AC-5**: `fadeSamples(samples, rate, inSec, outSec)` deja la primera muestra en ~0 y escala linealmente la rampa; `concatSamples([a,b])` concatena en orden.
- **sound-generator-tab-AC-6**: `assignEntry(parts, part, slug, file, loop)` devuelve el mapa de partes con `part → {file, loop}` (inmutable, sin mutar la entrada previa).
- **sound-generator-tab-AC-7** (manual): el tab "Sonidos" abre, lista las pistas de `.lemon/sounds/`, reproduce con waveform, permite seleccionar un tramo, arrastrar una pista a una parte y arrastrarla al agente adjuntándola al composer.

## Test Plan

AC-tagged tests (`// sound-generator-tab-AC-N`):
- AC-1: `src/features/sound/sound.test.ts` — `docKey` del sound doc y aceptación del tipo.
- AC-2: `src/features/sound/sound.test.ts` — unicidad de `soundSlug`.
- AC-3: `src/features/sound/sound.test.ts` — `parseMeta` + `withLoop` set/clear.
- AC-4: `src/features/sound/audio.test.ts` — `trimSamples` recorta tramo exacto; `encodeWav` cabecera válida (comprobar bytes RIFF/WAVE/fmt/data y tamaño).
- AC-5: `src/features/sound/audio.test.ts` — `fadeSamples` y `concatSamples`.
- AC-6: `src/features/sound/sound.test.ts` — `assignEntry` inmutable.

Additional targeted tests:
- `npm run build` (tsc -b + vite build) compila sin errores de tipos.
- Suite completa `npm test` (node --test) sigue verde.

Manual checks (AC-7, sin cobertura automática — UI con wavesurfer/DnD/AudioContext no corre en node):
- Abrir proyecto → tab "Sonidos" visible tras "3D"; crear pista con descripción → el agente genera un WAV en `.lemon/sounds/{slug}/`.
- Reproducir, ver waveform, seleccionar X→Y s, recortar (trim) → suena el tramo.
- Marcar loop con puntos intro/cuerpo → reproduce en bucle sin corte.
- Arrastrar pista al panel "Partes" (menú) → se copia a `assets/audio/` y aparece asignada.
- Arrastrar pista al chat del agente → se adjunta su ruta al composer.

Not testing (con motivo):
- wavesurfer render, AudioContext decode, DnD DOM — sin entorno DOM en el runner; cubierto por checks manuales.
- Generación real de audio por el agente — depende del entorno de ejecución del usuario (ya lo usa hoy en codex).

## Implementation Plan

> Nota: 9 pasos — excede el tope de 7. Aceptado explícitamente por el usuario (ver Assumptions). Cada paso es distinto.

1. **Audio helpers** — `src/features/sound/audio.ts`: `trimSamples`, `fadeSamples`, `concatSamples`, `gainSamples`, `encodeWav` (PCM16, puros sobre `Float32Array`). + `audio.test.ts` (AC-4, AC-5). *(TDD: test primero → RED → impl → GREEN)*
2. **Store + lógica pura** — `src/features/sound/sound.ts`: tipos (`SoundEntry`, `SoundMeta`, `Parts`), `soundSlug`, `parseMeta`, `withLoop`, `assignEntry`, `keyOf`, `soundDir`, store zustand (`items/selected/chats/running/sideWidth`), `loadSounds` (via `fs.list`), `soundChat` (espejo `modelChat`, rol `sonidos`), `createSound`/`regenSound` (prompt al agente), `assignPart` (copia a `assets/audio/` + escribe `parts.json`), `setLoop`, `trashSound`. + `sound.test.ts` (AC-1 re-export de docKey, AC-2, AC-3, AC-6). *(TDD en funciones puras)*
3. **Rol de agente** — `src/features/agents/roles.ts`: añadir `"sonidos"` a `ROLES` + `ROLE_LABEL`.
4. **Seed del agente** — `src/features/agents/seed.ts`: `FOCUS.sonidos` (prompt: generar audio escribiendo/ejecutando scripts, guardar WAV en `.lemon/sounds/{slug}/audio.wav`) + excluir `sonidos` de `CHAT_ASSISTANTS` (vive en su tab).
5. **Registro del tab** — `src/stores/uiStore.ts`: `{kind:"sound"}` en `CenterDoc` + rama en `docKey`.
6. **Render del tab** — `src/components/editor/EditorView.tsx`: fijar "Sonidos" tras "models", `label`, icono (`Music`/`AudioLines` de lucide), y rama `doc.kind === "sound" ? <SoundView root={path}/>`.
7. **Vista principal** — `src/components/sound/SoundView.tsx`: lista de pistas + detalle + `ChatView` embebido por pista (patrón ModelsView), botón crear.
8. **Reproductor + editor de onda** — `src/components/sound/WaveEditor.tsx`: wavesurfer.js + plugin regions (carga desde `fs.readBase64` → blob), seleccionar tramo, trim/fade/concat (usa `audio.ts`, re-escribe WAV), marcar loop intro/cuerpo, reproducir en bucle. "Cambiar este tramo" → exporta el tramo y lo manda al chat del agente.
9. **Panel Partes + DnD** — `src/components/sound/PartsPanel.tsx`: lista de partes (menú/nivel/victoria/sfx…) con drop-zone (`dropZone`) para asignar, flag/puntos de loop visibles; `startDrag` en cada pista y acción "al agente" (`toAgent`). Añadir `wavesurfer.js` a package.json.

## Risks / Edge Cases

- **wavesurfer + React StrictMode**: doble montaje puede duplicar instancias → crear/destruir en `useEffect` con cleanup y ref guard.
- **AudioContext samplerate ≠ WAV rate**: decodificar siempre con el rate del contexto y encodear con ese mismo rate para evitar pitch shift.
- **El agente no genera WAV** (usa mp3/ogg): `loadSounds` acepta cualquier extensión de audio (`media.ts` AUDIO regex); el editor determinista solo opera sobre WAV y avisa si el formato no es decodificable.
- **Loop sin corte**: puntos mal puestos → click audible; se mitiga con snap a cruce por cero opcional (si no, se acepta como residual de la Fase actual).
- **parts.json concurrente** con el agente editándolo: escritura con `fs.write` (último gana); aceptado, baja probabilidad.
- **Entorno sin python/ffmpeg**: la generación falla con mensaje del agente; fuera de nuestro control (el usuario ya lo usa en codex).

## Assumptions

Confirmadas con el usuario:
- Workflow **SDD-Lite forzado** aunque exceda 7 pasos; el usuario asume el "done" menos riguroso.
- Backend de generación = **el agente codex** escribe/ejecuta scripts; **sin Rust nuevo**.
- Editor **completo** (waveform + seleccionar tramo + recortar/fade/concatenar + modificar vía agente).
- **wavesurfer.js** (gratis) añadido.
- Librería en **`.lemon/sounds/{slug}/`**; al asignar se **copia a `assets/audio/`**.
- Ediciones deterministas en navegador (Web Audio); cambios creativos del tramo → agente.
- Loop por **puntos intro/cuerpo en JSON sidecar** + Web Audio `loopStart/loopEnd`.

Decididas sin preguntar (reversibles):
- Rol de agente nuevo `sonidos` (no reutilizar `general`) para prompt y modelo propios en Ajustes.
- Formato de edición determinista = WAV PCM16 (simple, sin deps de encoding).
- Partes por defecto: `menu`, `nivel`, `victoria`, `derrota`, `sfx` (editable).

---

## Result

<!-- filled by Step 4 -->

### AC Verification

| AC                          | Status   | Evidence |
|-----------------------------|----------|----------|
| sound-generator-tab-AC-1    | PASS     | `sound.test.ts` "tab identity and folder layout" (tag ×1) — `SOUND_DOC_KIND==="sound"`, `soundDir`. Registro real en uiStore/EditorView verificado por `tsc -b` + manual AC-7. |
| sound-generator-tab-AC-2    | PASS     | `sound.test.ts` "soundSlug is kebab-case and unique" (tag ×1). |
| sound-generator-tab-AC-3    | PASS     | `sound.test.ts` "parseMeta…/withLoop" + "tolerates garbage" (tag ×2). |
| sound-generator-tab-AC-4    | PASS     | `audio.test.ts` trimSamples (exact + clamp) + encodeWav header (tag ×3). |
| sound-generator-tab-AC-5    | PASS     | `audio.test.ts` fadeSamples + concatSamples + gainSamples (tag ×3). |
| sound-generator-tab-AC-6    | PASS     | `sound.test.ts` "assignEntry… without mutating" (tag ×1). |
| sound-generator-tab-AC-7    | PENDIENTE (manual) | UI con Web Audio/canvas/DnD — no corre en node. Requiere abrir la app (ver checks manuales). El usuario lo probará en vivo. |

### Tests

Ran:
- `npx tsc -b` → exit 0 (type-check de todo el proyecto, incl. nuevos archivos + wiring en uiStore/EditorView/seed/roles).
- `node --test src/features/sound/*.test.ts` → 11/11 pass (AC-1..AC-6).
- `npm test` (suite completa) → 163/164 pass. El único fallo (`models3d/spec.test.ts` "every engine is told how to build models") es **PREEXISTENTE** y ajeno: proviene de `src/features/chat/env.ts` ya modificado antes de esta sesión; probado stasheando roles.ts/seed.ts → sigue fallando (10 pass / 1 fail), luego no lo causan mis cambios.
- `npm run build` (tsc + vite) → ✓ built in 935ms.

Not run (con motivo):
- AC-7 (UI): sin DOM/AudioContext en el runner node; cubierto por checks manuales al abrir la app.
- Cobertura 90%: no hay tooling de coverage configurado en el repo (`node --test`); gate omitido.

### Notes

- **Sin red en el entorno** → no se pudo instalar `wavesurfer.js`. Siguiendo tu indicación ("si no, hazlo sin esa dep"), la forma de onda es **dependency-free**: Web Audio API (`decodeAudioData`) + canvas + selección por drag + play con `loopStart/loopEnd`. Cero dependencias nuevas; `package.json` intacto.
- **Sin Rust nuevo**: generación por el agente (rol `sonidos`), ficheros gestionados con los servicios `fs` existentes. No hubo que recompilar Tauri.
- Pendiente de tu prueba en vivo (AC-7): crear pista, ver onda, seleccionar tramo, recortar/fade/loop, asignar a parte (arrastrar al panel), arrastrar la pista al chat del agente.
- Posible follow-up: snap a cruce por cero en puntos de loop; export a mp3/ogg desde el editor; wavesurfer real cuando haya red (opcional, ya funciona sin él).
