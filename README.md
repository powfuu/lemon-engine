# Lemon Studio

Motor de escritorio (Tauri 2, macOS y Windows) para crear juegos en Godot con agentes autónomos de OpenAI.

## Qué es

- **Izquierda**: proyectos Godot, git, repositorio del estudio, secciones, chats, canales de Discord, agentes y tareas.
- **Centro**: chat con agentes de OpenAI (solo OpenAI), secciones y Discord.
- **Derecha**: panel **Juego** (Godot con recarga en vivo), **Web** (HTML/CSS local) y **Consola**.

## Requisitos

Node 22.18+, git, Rust (rustup) y, para el panel Juego, Godot 4.3+. Comprueba todo con:

```sh
npm run doctor
```

## Instalación macOS (sin sudo)

```sh
xcode-select --install
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
source "$HOME/.cargo/env"
```

Instala Node 22.18+ (nodejs.org, nvm o fnm) y git. Coloca Godot 4.3+ (`Godot.app`) en `/Applications` o `~/Applications`.

## Instalación Windows

Doble clic en `setup.cmd`: instala las herramientas necesarias (Rust, etc.). Después reinicia la terminal y ejecuta `npm run doctor`.

## Primer arranque

```sh
npm run doctor
npm install
npm run tauri dev
```

Luego, en **Ajustes**: guarda la clave de OpenAI y el token del bot de Discord (se guardan en el llavero del sistema, nunca en archivos), elige el modelo por rol (por defecto `Astra`) y configura el estudio.

## Repositorio del estudio

Repositorio git aparte, compartido por todo el equipo y todos los juegos. En Ajustes → Estudio puedes elegir una carpeta existente, clonar por URL o crear uno nuevo. Estructura:

```
<estudio>/
  lemon-studio.json                 { version:1, discord:{ guildId, channels:{ "<seccion>": "<canalId>" } } }
  agents.json                       agentes globales
  sections/<id>/...                 secciones globales (md, png, mp3, ...)
  games/<juego>/sections/<id>/...   secciones por juego
  games/<juego>/tasks.json          tareas del juego
```

Secciones: Sprites, Personajes, Música, Historia, Avances, Bugs, General. Se comparten con commit + push del Estudio desde la barra lateral. Nada del equipo se escribe en el repo del juego.

## Agente autónomo

El agente funciona como Claude Code CLI: lista, lee, busca, escribe, edita y borra archivos, ejecuta comandos (godot, git, npm...) y operaciones git, en bucle hasta terminar (máx. 40 rondas por mensaje) y **sin pedir confirmación**.

- Las rutas deben estar dentro del proyecto del juego o del estudio; el `cwd` de los comandos también.
- Los comandos NO están aislados (sandbox) más allá del `cwd`: pueden hacer lo que haga tu usuario. Úsalo con repos con commits.
- Tiempo máximo por comando: 120 s (configurable hasta 600 s).
- **Detener** aborta la respuesta y mata los comandos en curso.
- **Deshacer cambios del agente** restaura los archivos modificados en ese turno (snapshots git de ambos repos).
- Cada llamada a herramienta se muestra en vivo en el chat.

## Bot de Discord

La pestaña Discord permite leer canales de texto y publicar mensajes con la identidad del bot.

1. discord.com/developers → New Application → Bot.
2. Activa **Message Content Intent**.
3. OAuth2 → URL Generator: scope `bot`, permisos View Channel, Send Messages, Attach Files y Read Message History. Si el bot ya está en el servidor, habilita esos permisos para su rol en los canales correspondientes.
4. Copia el ID del servidor (Ajustes de Discord → Avanzado → Modo desarrollador → clic derecho en el servidor → Copiar ID).
5. Pega el token del bot y el ID en Ajustes.

## Godot: exportación Web

El panel Juego exporta el proyecto a HTML5 y lo recarga al guardar cambios.

1. Godot 4.3+ instalado (PATH, `/Applications` o `~/Applications`).
2. Editor → Manage Export Templates → Download.
3. Project → Export → Add... → **Web**, con el nombre exactamente `Web`.

## Estado por plataforma

Verificado el 2026-12-18 en macOS (Apple Silicon): `npm run typecheck`, `npm test` (37 pruebas), `cargo test` (63 pruebas) y `npm run tauri build -- --debug --no-bundle` pasan sin errores.

| Plataforma | Estado |
| --- | --- |
| macOS | Compila y pasa pruebas. Panel Juego nativo y web. |
| Windows | No verificado localmente; se valida con el CI de GitHub (`.github/`) al hacer push. |

Límites conocidos:

- Juego mantiene la sesión en Nativo y Web al guardar. Actualiza GDScript, shaders y texturas PNG, JPEG o WebP cargadas del mismo tamaño. Para cambios estructurales de escenas, nuevos recursos o cambios de configuración, pulsa Reiniciar juego. Las vistas previas usan copias temporales del proyecto.
- Discord permite arrastrar adjuntos a Assets o al agente y preparar hasta 10 adjuntos de 10 MB cada uno por mensaje. El bot publica al pulsar Enviar o Intro.
- Los comandos del agente no están aislados más allá del `cwd`.
- Deshacer depende de objetos git, que git conserva unas 2 semanas.
