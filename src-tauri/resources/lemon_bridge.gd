extends Node
# Lemon Studio bridge: lets the host app position/size this game window over UDP.
# On macOS the window never takes focus (Stage Manager would hide the editor):
# the editor captures mouse/keyboard over its viewport and forwards them here.
var udp := PacketPeerUDP.new()
var forwarded := false
var detached := false
var _fps := 0
# Recording: raw frames written into rec_dir every 1/rec_fps s (Lemon Studio encodes them to MP4 live).
var rec_dir := ""
var rec_fps := 40.0
var rec_view: SubViewport
var rec_started := 0
var rec_tick := -1
var rec_tasks: Array[int] = []
var rec_files: Array[String] = []
var rec_n := 0

# The preview host supplies changes only to this private game copy.
var _web_callback: JavaScriptObject
var _hot_timer: float = 0.0
var _scene_reload_queued := false
var _swaps: Dictionary = {}
# Scene file -> its node map as the running game knows it (baseline for in-place hot reload).
var _known_scenes: Dictionary = {}
# Set while applying a patch that landed but only shows after a restart (setup code, a node that
# changed type). Hot reload never rebuilds or restarts anything: it reports "pending" instead.
var _needs_restart := false
var _func_re := RegEx.create_from_string("^(?:static\\s+)?func\\s+([A-Za-z_]\\w*)")
const PATCH_DIR := "res://.godot/lemon-live"

func _web_patch(args: Array) -> void:
	if args.size() == 1 and args[0] is String:
		if args[0] == "capture":
			await RenderingServer.frame_post_draw
			JavaScriptBridge.get_interface("window").lemonDrawn()
		else:
			_apply_patch(args[0])

func _poll_changes(delta: float) -> void:
	_hot_timer += delta
	if _hot_timer < 0.15:
		return
	_hot_timer = 0.0
	var dir := DirAccess.open(PATCH_DIR)
	if dir == null:
		return
	for file: String in dir.get_files():
		if file.ends_with(".json"):
			var text := FileAccess.get_file_as_string(PATCH_DIR.path_join(file))
			dir.remove(file)
			_apply_patch(text)

func _apply_patch(text: String) -> void:
	_needs_restart = false
	var patch: Variant = JSON.parse_string(text)
	if not patch is Dictionary:
		return
	if str(patch.get("cmd", "")) == "reload_scene":
		get_tree().call_deferred("reload_current_scene")
		return
	var path := str(patch.get("path", ""))
	if not path.begins_with("res://") or path.contains("..") or path.begins_with("res://addons/lemon_bridge/"):
		return
	var ext := path.get_extension().to_lower()
	# Read at process start. Hot reload must not pretend these landed, and must not ask for a restart either.
	if ext == "godot" or ext == "gdextension":
		_report(false, path)
		return
	var source := str(patch.get("source", ""))
	var resource: Resource = ResourceLoader.get_cached_ref(path)
	var ok := false
	if ext == "gd" or resource is GDScript:
		ok = _hot_script(path, source, resource as GDScript)
	elif ext == "gdshader" or resource is Shader:
		ok = _hot_shader(path, source, resource as Shader)
	elif ext in ["png", "jpg", "jpeg", "webp"]:
		ok = _hot_texture(path, source, resource as Texture2D)
	elif ext == "tscn":
		ok = _hot_packed(path, source)
	elif ext == "tres":
		ok = _hot_tres(path, source)
	elif ext in ["scn", "res"]:
		ok = _hot_binary(path, source)
	elif ext in ["ogg", "wav", "mp3"]:
		ok = _hot_audio(path, source, resource)
	elif ext in ["ttf", "otf"]:
		ok = _hot_font(path, source, resource)
	elif ext in ["glb", "gltf"]:
		ok = _hot_model(path, source)
	if ok and _needs_restart:
		_report_setup(path)
	else:
		_report(ok, path)

# Applied, but part of it only shows after a restart: the studio shows "Reinicio pendiente".
func _report_setup(path: String) -> void:
	var result := "[LemonSetup] " + path
	if OS.has_feature("web") and JavaScriptBridge.get_interface("lemonReady") != null:
		JavaScriptBridge.get_interface("window").parent.postMessage(result, "*")
	else:
		print(result)

func _report(ok: bool, path: String) -> void:
	var result := ("[LemonLive] " if ok else "[LemonPending] ") + path
	if OS.has_feature("web") and JavaScriptBridge.get_interface("lemonReady") != null:
		JavaScriptBridge.get_interface("window").parent.postMessage(result, "*")
	else:
		print(result)

func _mkdir(dir: String) -> void:
	if dir == "" or dir == "res://" or dir == "user://":
		return
	if not DirAccess.dir_exists_absolute(dir):
		DirAccess.make_dir_recursive_absolute(dir)

# Web exports keep res:// inside a read-only PCK. The copy the game can load lives under user://.
func _write_text(path: String, source: String) -> String:
	var dest := "user://lemon-live/" + path.trim_prefix("res://") if OS.has_feature("web") else path
	if dest == path and _same_on_disk(path, source):
		return dest
	_mkdir(dest.get_base_dir())
	var file := FileAccess.open(dest, FileAccess.WRITE)
	if file == null and dest == path:
		dest = "user://lemon-live/" + path.trim_prefix("res://")
		_mkdir(dest.get_base_dir())
		file = FileAccess.open(dest, FileAccess.WRITE)
	if file == null:
		return ""
	file.store_string(source)
	file.close()
	return dest

# Writing a file the studio watches makes it send the same patch again: an endless reload loop
# (a large script recompiling every few seconds froze the game). Never rewrite identical content.
func _same_on_disk(path: String, source: String) -> bool:
	return FileAccess.file_exists(path) and FileAccess.get_file_as_string(path) == source

func _mirror_script(path: String, source: String) -> void:
	if OS.has_feature("web") or _same_on_disk(path, source):
		return
	var file := FileAccess.open(path, FileAccess.WRITE)
	if file == null:
		return
	file.store_string(source)
	file.close()

func _hot_script(path: String, source: String, existing: GDScript) -> bool:
	var script := existing
	var created := false
	if script == null:
		script = ResourceLoader.load(path, "", ResourceLoader.CACHE_MODE_REUSE) as GDScript
	if script == null:
		script = GDScript.new()
		created = true
	var previous := script.source_code
	script.source_code = source
	var err := script.reload(true)
	if err != OK:
		script.source_code = source
		err = script.reload(false)
	if err != OK:
		if not created:
			script.source_code = previous
			script.reload(false)
		return false
	if created:
		script.take_over_path(path)
	_mirror_script(path, source)
	# Reloading keeps everything running as it is. What the game built while starting (_ready and
	# what it calls: HUD text, the level…) does not run again, and re-running it would reset the
	# game. So: nodes that define _lemon_hot_reload() refresh themselves; otherwise the change is
	# reported as "Reinicio pendiente". Nothing is rebuilt or restarted.
	if not created and previous != "" and _setup_changed(previous, source):
		if _call_hot_hooks(get_tree().root, script) == 0:
			if OS.has_feature("web"):
				# The web has no process restart: rebuild the scene in place with the new code and
				# put the whole game state back (same as a native hot reload restart, no page reload).
				_soft_restart.call_deferred()
			else:
				_needs_restart = true
	# A brand-new script is not used by anything running yet: nothing to reload (native).
	if created and OS.has_feature("web"):
		_queue_scene_reload()
	return true

func _hot_shader(path: String, source: String, existing: Shader) -> bool:
	var shader := existing
	if shader == null:
		shader = ResourceLoader.load(path, "", ResourceLoader.CACHE_MODE_REUSE) as Shader
	if shader == null:
		shader = Shader.new()
		shader.take_over_path(path)
	shader.code = source
	_mirror_script(path, source)
	return true

func _decode_image(path: String, b64: String) -> Image:
	var image := Image.new()
	var bytes := Marshalls.base64_to_raw(b64)
	var err := FAILED
	match path.get_extension().to_lower():
		"png": err = image.load_png_from_buffer(bytes)
		"jpg", "jpeg": err = image.load_jpg_from_buffer(bytes)
		"webp": err = image.load_webp_from_buffer(bytes)
		_: return null
	return image if err == OK else null

func _hot_texture(path: String, b64: String, existing: Texture2D) -> bool:
	var image := _decode_image(path, b64)
	if image == null:
		return false
	var tex := existing
	if tex == null:
		tex = ResourceLoader.load(path, "", ResourceLoader.CACHE_MODE_REUSE) as Texture2D
	if tex != null:
		var rid := RenderingServer.texture_2d_create(image)
		if not rid.is_valid():
			return false
		# Same RID: sprites keep drawing, including when the bitmap size changed.
		RenderingServer.texture_replace(tex.get_rid(), rid)
		tex.emit_changed()
		return true
	var created := ImageTexture.create_from_image(image)
	created.take_over_path(path)
	if OS.has_feature("web"):
		_queue_scene_reload()
	return true

func _hot_packed(path: String, source: String) -> bool:
	# What the scene looked like before this edit, to apply only the differences.
	var before := _scene_map(ResourceLoader.get_cached_ref(path) as PackedScene)
	var dest := _write_text(path, source)
	if dest == "":
		return false
	var mode := ResourceLoader.CACHE_MODE_REPLACE if dest == path else ResourceLoader.CACHE_MODE_IGNORE
	var loaded := ResourceLoader.load(dest, "", mode)
	if not loaded is PackedScene:
		return false
	var packed := loaded as PackedScene
	if dest != path:
		packed.take_over_path(path)
	_apply_scene(path, before, packed)
	return true

func _copy_onto(old: Resource, loaded: Resource) -> void:
	for prop in loaded.get_property_list():
		var usage := int(prop.usage)
		if (usage & PROPERTY_USAGE_STORAGE) == 0:
			continue
		var prop_name := str(prop.name)
		if prop_name in ["resource_path", "resource_name", "script"]:
			continue
		old.set(prop_name, loaded.get(prop_name))
	old.emit_changed()

func _hot_tres(path: String, source: String) -> bool:
	var old := ResourceLoader.get_cached_ref(path)
	var dest := _write_text(path, source)
	if dest == "":
		return false
	var mode := ResourceLoader.CACHE_MODE_REPLACE if dest == path else ResourceLoader.CACHE_MODE_IGNORE
	var loaded := ResourceLoader.load(dest, "", mode)
	if loaded == null:
		return false
	if old and old != loaded:
		_copy_onto(old, loaded)
		return true
	if dest != path:
		loaded.take_over_path(path)
	# Not cached before: nothing running uses it yet, so there is nothing to reload.
	loaded.emit_changed()
	return true

func _hot_binary(path: String, b64: String) -> bool:
	var before := _scene_map(ResourceLoader.get_cached_ref(path) as PackedScene)
	var bytes := Marshalls.base64_to_raw(b64)
	var dest := "user://lemon-live/" + path.trim_prefix("res://") if OS.has_feature("web") else path
	_mkdir(dest.get_base_dir())
	var file := FileAccess.open(dest, FileAccess.WRITE)
	if file == null:
		return false
	file.store_buffer(bytes)
	file.close()
	var mode := ResourceLoader.CACHE_MODE_REPLACE if dest == path else ResourceLoader.CACHE_MODE_IGNORE
	var loaded := ResourceLoader.load(dest, "", mode)
	if loaded == null:
		return false
	if dest != path:
		loaded.take_over_path(path)
	if loaded is PackedScene:
		_apply_scene(path, before, loaded as PackedScene)
	else:
		loaded.emit_changed()
	return true

func _hot_audio(path: String, b64: String, existing: Resource) -> bool:
	var bytes := Marshalls.base64_to_raw(b64)
	var ext := path.get_extension().to_lower()
	var stream: Resource = existing if existing != null else ResourceLoader.load(path, "", ResourceLoader.CACHE_MODE_REUSE)
	if ext == "mp3" and stream != null and stream.get_class() == "AudioStreamMP3":
		stream.set("data", bytes)
		_replay(stream)
		return true
	if ext == "ogg" and ClassDB.class_exists("AudioStreamOggVorbis"):
		var fresh: Variant = ClassDB.class_call_static("AudioStreamOggVorbis", "load_from_buffer", bytes)
		if fresh == null:
			return false
		return _swap_stream(path, stream, fresh as AudioStream)
	if ext == "wav":
		var wav := _wav_stream(bytes)
		if wav == null:
			return false
		if stream is AudioStreamWAV:
			var live := stream as AudioStreamWAV
			live.format = wav.format
			live.mix_rate = wav.mix_rate
			live.stereo = wav.stereo
			live.data = wav.data
			_replay(live)
			return true
		return _swap_stream(path, stream, wav)
	if ext == "mp3" and ClassDB.class_exists("AudioStreamMP3"):
		var created: AudioStream = ClassDB.instantiate("AudioStreamMP3")
		created.set("data", bytes)
		return _swap_stream(path, stream, created)
	return false

# Players keep the old resource object. Point them at the new one without reloading the scene.
func _swap_stream(path: String, old: Resource, stream: AudioStream) -> bool:
	_rebind_audio(get_tree().root, old, stream)
	stream.take_over_path(path)
	return true

func _replay(stream: Resource) -> void:
	_rebind_audio(get_tree().root, stream, stream as AudioStream)

func _rebind_audio(node: Node, old: Resource, stream: AudioStream) -> void:
	if node == null or stream == null:
		return
	if node is AudioStreamPlayer:
		_rebind_player(node, old, stream)
	elif node is AudioStreamPlayer2D:
		_rebind_player(node, old, stream)
	elif node is AudioStreamPlayer3D:
		_rebind_player(node, old, stream)
	for child in node.get_children():
		_rebind_audio(child, old, stream)

func _rebind_player(node: Node, old: Resource, stream: AudioStream) -> void:
	if node.stream != old and node.stream != stream:
		return
	var was: bool = node.playing
	node.stream = stream
	if was:
		node.play()

func _wav_stream(b: PackedByteArray) -> AudioStreamWAV:
	if b.size() < 12:
		return null
	if b.slice(0, 4).get_string_from_ascii() != "RIFF" or b.slice(8, 12).get_string_from_ascii() != "WAVE":
		return null
	var i := 12
	var format := 1
	var channels := 1
	var rate := 44100
	var bits := 16
	var data := PackedByteArray()
	while i + 8 <= b.size():
		var id := b.slice(i, i + 4).get_string_from_ascii()
		var size := b[i + 4] | (b[i + 5] << 8) | (b[i + 6] << 16) | (b[i + 7] << 24)
		var start := i + 8
		if size < 0 or start + size > b.size():
			return null
		if id == "fmt " and size >= 16:
			format = b[start] | (b[start + 1] << 8)
			channels = b[start + 2] | (b[start + 3] << 8)
			rate = b[start + 4] | (b[start + 5] << 8) | (b[start + 6] << 16) | (b[start + 7] << 24)
			bits = b[start + 14] | (b[start + 15] << 8)
		elif id == "data":
			data = b.slice(start, start + size)
		i = start + size + (size & 1)
	if data.is_empty() or format != 1:
		return null
	var wav := AudioStreamWAV.new()
	wav.mix_rate = rate
	wav.stereo = channels >= 2
	if bits == 8:
		wav.format = AudioStreamWAV.FORMAT_8_BITS
	elif bits == 16:
		wav.format = AudioStreamWAV.FORMAT_16_BITS
	else:
		return null
	wav.data = data
	return wav

func _hot_font(path: String, b64: String, existing: Resource) -> bool:
	var bytes := Marshalls.base64_to_raw(b64)
	var font := existing as FontFile
	if font == null:
		font = ResourceLoader.load(path, "", ResourceLoader.CACHE_MODE_REUSE) as FontFile
	if font == null:
		font = FontFile.new()
		font.data = bytes
		font.take_over_path(path)
		if OS.has_feature("web"):
			_queue_scene_reload()
		return true
	font.data = bytes
	font.emit_changed()
	return true

func _hot_model(path: String, b64: String) -> bool:
	if not ClassDB.class_exists("GLTFDocument") or not ClassDB.class_exists("GLTFState"):
		return false
	var doc: Variant = ClassDB.instantiate("GLTFDocument")
	var state: Variant = ClassDB.instantiate("GLTFState")
	var err: Variant = doc.append_from_buffer(Marshalls.base64_to_raw(b64), path.get_base_dir(), state)
	if int(err) != OK:
		return false
	var node: Node = doc.generate_scene(state)
	if node == null:
		return false
	var packed := PackedScene.new()
	var pack_err := packed.pack(node)
	node.free()
	if pack_err != OK:
		return false
	packed.take_over_path(path)
	if OS.has_feature("web"):
		_swaps[path] = packed
		_queue_scene_reload()
		return true
	_needs_restart = true # running instances keep the old model until a restart
	return true

# ── In-place scene hot reload (native) ─────────────────────────────────────────────────────
# reload_current_scene() rebuilt the whole level: the game lost its state and showed its
# loading again. Instead, compare the scene file before and after the edit and apply only the
# differences to the nodes that are already running.

# node path -> {type, props} as written in the scene file.
func _scene_map(packed: PackedScene) -> Dictionary:
	var out := {}
	if packed == null:
		return out
	var state := packed.get_state()
	for i in state.get_node_count():
		var props := {}
		for j in state.get_node_property_count(i):
			props[state.get_node_property_name(i, j)] = state.get_node_property_value(i, j)
		out[str(state.get_node_path(i))] = {"type": str(state.get_node_type(i)), "props": props}
	return out

# Running copies of a scene file: the current level and any instance of it inside the tree.
func _live_instances(node: Node, path: String, out: Array[Node]) -> void:
	if node.scene_file_path == path:
		out.append(node)
		return
	for child in node.get_children():
		_live_instances(child, path, out)

# Godot drops a PackedScene from its cache once the level is instanced, so the version before an
# edit is remembered here when each scene enters the game.
func _track_scenes() -> void:
	if OS.has_feature("web"):
		return # web tracks scenes from its own _ready branch
	get_tree().node_added.connect(_remember_scene)
	get_tree().node_added.connect(_on_level_added)
	_remember_tree(get_tree().root)

# ── Baseline: the scene as its setup left it ───────────────────────────────────────────────
# A restart must bring back what changed while playing (sprite, weapon, frame, text, health…)
# but not undo code edits (a new HUD text). So right after a level is set up the bridge notes
# every value, and a snapshot only keeps what differs from that (or was restored before).

var _baseline: Dictionary = {}
var _baseline_scene: Node = null
var _restored_keys: Dictionary = {}
var _restore_active := false
const _SKIP_PROPS := ["script", "name", "unique_name_in_owner", "scene_file_path", "owner", "multiplayer"]

func _on_level_added(node: Node) -> void:
	if node.get_parent() != get_tree().root or node == self:
		return
	_baseline_later(node)

func _baseline_later(node: Node) -> void:
	await get_tree().process_frame
	await get_tree().process_frame
	if _restore_active or not is_instance_valid(node) or node != get_tree().current_scene:
		return
	_restored_keys = {}
	_take_baseline(node)

func _take_baseline(scene: Node) -> void:
	_baseline_scene = scene
	_baseline = {}
	_baseline_walk(scene, scene)

func _baseline_walk(root: Node, node: Node) -> void:
	var rel := "." if node == root else str(root.get_path_to(node))
	_baseline[rel] = {"vars": _vars_of(node, root), "props": _props_of(node, root)}
	for child in node.get_children():
		_baseline_walk(root, child)

# Stored engine properties of a node (texture, frame, flip, colour, text, velocity, tiles…).
func _props_of(node: Node, root: Node) -> Dictionary:
	var out := {}
	for prop in node.get_property_list():
		var usage := int(prop.usage)
		if (usage & PROPERTY_USAGE_STORAGE) == 0 or (usage & PROPERTY_USAGE_SCRIPT_VARIABLE) != 0:
			continue
		var key := str(prop.name)
		if key in _SKIP_PROPS:
			continue
		var packed: Variant = _pack(node.get(key), root)
		if not (packed is String and packed == _SKIP):
			out[key] = packed
	return out

# Keep what changed since the baseline, plus what a previous restore put back.
func _changed(now: Dictionary, base: Variant, rel: String, kind: String) -> Dictionary:
	if not base is Dictionary:
		return now
	var out := {}
	for k in now:
		if not (base as Dictionary).has(k) or base[k] != now[k] or _restored_keys.has(rel + "\t" + kind + "\t" + str(k)):
			out[k] = now[k]
	return out

# Playback state that is not a stored property: animations, sprite frames, timers, sounds.
func _runtime_of(node: Node) -> Dictionary:
	if node is AnimationPlayer:
		var ap := node as AnimationPlayer
		if ap.current_animation != "":
			return {"anim": str(ap.current_animation), "pos": ap.current_animation_position, "playing": ap.is_playing(), "speed": ap.speed_scale}
	elif node is AnimatedSprite2D or node is AnimatedSprite3D:
		return {"anim": str(node.animation), "frame": node.frame, "progress": node.frame_progress, "playing": node.is_playing()}
	elif node is Timer:
		var t := node as Timer
		return {"left": t.time_left, "stopped": t.is_stopped(), "paused": t.paused}
	elif node is AudioStreamPlayer or node is AudioStreamPlayer2D or node is AudioStreamPlayer3D:
		if node.playing:
			return {"playing": true, "pos": node.get_playback_position()}
	return {}

func _apply_runtime(node: Node, rt: Dictionary) -> void:
	if node is AnimationPlayer:
		var ap := node as AnimationPlayer
		var anim := str(rt.get("anim", ""))
		if anim != "" and ap.has_animation(anim):
			ap.speed_scale = float(rt.get("speed", 1.0))
			ap.play(anim)
			ap.seek(float(rt.get("pos", 0.0)), true)
			if not bool(rt.get("playing", true)):
				ap.pause()
	elif node is AnimatedSprite2D or node is AnimatedSprite3D:
		var anim := StringName(str(rt.get("anim", "")))
		if node.sprite_frames != null and node.sprite_frames.has_animation(anim):
			node.play(anim)
			node.set_frame_and_progress(int(rt.get("frame", 0)), float(rt.get("progress", 0.0)))
			if not bool(rt.get("playing", true)):
				node.pause()
	elif node is Timer:
		var t := node as Timer
		if bool(rt.get("stopped", true)):
			t.stop()
		else:
			t.start(maxf(0.001, float(rt.get("left", t.wait_time))))
		t.paused = bool(rt.get("paused", false))
	elif node is AudioStreamPlayer or node is AudioStreamPlayer2D or node is AudioStreamPlayer3D:
		if bool(rt.get("playing", false)):
			node.play(float(rt.get("pos", 0.0)))

func _apply_props(node: Node, props: Dictionary, root: Node) -> void:
	for key in props:
		if not (str(key) in node):
			continue
		var raw: Variant = props[key]
		var v: Variant = _unpack(raw, root)
		if _resolved(raw, v):
			node.set(key, v)

func _remember_tree(node: Node) -> void:
	_remember_scene(node)
	for child in node.get_children():
		_remember_tree(child)

func _remember_scene(node: Node) -> void:
	var file := node.scene_file_path
	if file == "" or _known_scenes.has(file) or not file.begins_with("res://"):
		return
	_known_scenes[file] = _scene_map(ResourceLoader.load(file, "", ResourceLoader.CACHE_MODE_REUSE) as PackedScene)

func _apply_scene(path: String, cached_before: Dictionary, packed: PackedScene) -> void:
	var before: Dictionary = _known_scenes.get(path, cached_before)
	if before.is_empty() or not _patch_live_scene(path, before, packed):
		if OS.has_feature("web"):
			_swaps[path] = packed # web: swap just those instances
			_queue_scene_reload()
		else:
			_needs_restart = true # rebuilding the level would reset the game
	_known_scenes[path] = _scene_map(packed)

# Edited properties are set on the live nodes, new nodes are added and removed ones freed.
# Positions reached while playing, variables, timers and autoloads stay as they are.
# Returns false when the edit cannot be applied this way (a node changed type).
func _patch_live_scene(path: String, before: Dictionary, packed: PackedScene) -> bool:
	var after := _scene_map(packed)
	for key: String in after:
		if before.has(key) and before[key]["type"] != after[key]["type"]:
			return false
	var roots: Array[Node] = []
	_live_instances(get_tree().root, path, roots)
	for live in roots:
		var template: Node = null
		for key: String in after:
			var target := live.get_node_or_null(NodePath(key))
			if not before.has(key):
				if target != null:
					continue # came along with a new parent, or created by the game itself
				if template == null:
					template = packed.instantiate()
				var fresh := template.get_node_or_null(NodePath(key))
				var parent_path := key.get_base_dir()
				var parent := live.get_node_or_null(NodePath(parent_path if parent_path != "" else "."))
				if fresh == null or parent == null:
					continue
				fresh.get_parent().remove_child(fresh)
				_own(fresh, null) # drop the temporary template as owner first
				parent.add_child(fresh)
				_own(fresh, live)
				continue
			if target == null:
				continue
			var old_props: Dictionary = before[key]["props"]
			var new_props: Dictionary = after[key]["props"]
			for prop: String in new_props:
				if not old_props.has(prop) or old_props[prop] != new_props[prop]:
					target.set(prop, new_props[prop])
			# A property removed from the file goes back to its default value.
			for prop: String in old_props:
				if new_props.has(prop):
					continue
				if template == null:
					template = packed.instantiate()
				var def := template.get_node_or_null(NodePath(key))
				if def != null:
					target.set(prop, def.get(prop))
		for key: String in before:
			if after.has(key) or key == ".":
				continue
			var gone := live.get_node_or_null(NodePath(key))
			if gone != null:
				gone.queue_free()
		if template != null:
			template.free()
	return true

func _own(node: Node, owner_node: Node) -> void:
	node.owner = owner_node
	for child in node.get_children():
		if child.owner == null or not child.owner.is_inside_tree():
			_own(child, owner_node)

# ── Script edits that change how things are set up ─────────────────────────────────────────

# Calls _lemon_hot_reload() on every node that uses the script and defines it, so the game can
# refresh what its setup built (HUD text…) without losing its state. Returns how many were called.
func _call_hot_hooks(node: Node, script: Script) -> int:
	var n := 0
	if node != self and node.get_script() == script and node.has_method("_lemon_hot_reload"):
		node.call_deferred("_lemon_hot_reload")
		n += 1
	for child in node.get_children():
		n += _call_hot_hooks(child, script)
	return n

# Top-level functions of a GDScript (name -> text) plus "@decls": member declarations
# (var/const/@onready…), whose initial values are also part of the setup.
func _script_parts(src: String) -> Dictionary:
	var parts := {}
	var current := ""
	var decls := PackedStringArray()
	for line in src.split("\n"):
		var text := line.strip_edges(false, true)
		if text.strip_edges() == "":
			continue
		var indented := line.begins_with("\t") or line.begins_with(" ")
		if not indented:
			var m := _func_re.search(text)
			if m:
				current = m.get_string(1)
				parts[current] = text + "\n"
				continue
			current = ""
			if not text.begins_with("#"):
				decls.append(text)
			continue
		if current != "":
			parts[current] += text + "\n"
		elif not text.strip_edges().begins_with("#"):
			decls.append(text)
	parts["@decls"] = "\n".join(decls)
	return parts

# True when the edit changes member declarations or any function reachable from the setup
# callbacks (_init, _enter_tree, _ready). Logic that runs later (_process, signal handlers…) is
# picked up by the reload itself, keeping all state.
func _setup_changed(old_src: String, new_src: String) -> bool:
	var a := _script_parts(old_src)
	var b := _script_parts(new_src)
	if str(a.get("@decls", "")) != str(b.get("@decls", "")):
		return true
	var seen := {}
	var todo: Array[String] = ["_init", "_enter_tree", "_ready"]
	while not todo.is_empty():
		var fn: String = todo.pop_back()
		if seen.has(fn):
			continue
		seen[fn] = true
		if str(a.get(fn, "")) != str(b.get(fn, "")):
			return true
		var body := str(a.get(fn, "")) + str(b.get(fn, ""))
		for other in b.keys():
			if other != "@decls" and not seen.has(other) and body.contains(str(other) + "("):
				todo.append(str(other))
		for other in a.keys():
			if other != "@decls" and not seen.has(other) and body.contains(str(other) + "("):
				todo.append(str(other))
	return false

func _queue_scene_reload() -> void:
	if _scene_reload_queued:
		return
	_scene_reload_queued = true
	_reload_scene.call_deferred()

func _reload_scene() -> void:
	_scene_reload_queued = false
	if OS.has_feature("web"):
		if not _swaps.is_empty():
			_apply_swaps()
		else:
			get_tree().reload_current_scene()
		return
	var current := get_tree().current_scene
	if current and current.scene_file_path != "":
		ResourceLoader.load(current.scene_file_path, "", ResourceLoader.CACHE_MODE_REPLACE)
	get_tree().reload_current_scene()

func _apply_swaps() -> void:
	var current := get_tree().current_scene
	var batch := _swaps.duplicate()
	_swaps.clear()
	if current == null:
		return
	var root_scene: PackedScene = null
	for key in batch:
		var scene_path := str(key)
		var packed: PackedScene = batch[key]
		if current.scene_file_path == scene_path:
			root_scene = packed
		else:
			_swap_instances(current, scene_path, packed)
	if root_scene:
		get_tree().change_scene_to_packed(root_scene)

func _swap_instances(node: Node, scene_path: String, packed: PackedScene) -> void:
	var found: Array[Node] = []
	_collect_instances(node, scene_path, found)
	for child in found:
		var parent := child.get_parent()
		if parent == null:
			continue
		var idx := child.get_index()
		var child_name := child.name
		var copy := packed.instantiate()
		copy.name = child_name
		parent.remove_child(child)
		parent.add_child(copy)
		parent.move_child(copy, idx)
		child.queue_free()

func _collect_instances(node: Node, scene_path: String, found: Array[Node]) -> void:
	for child in node.get_children():
		if child.scene_file_path == scene_path:
			found.append(child)
		else:
			_collect_instances(child, scene_path, found)

func _ready() -> void:
	if OS.has_feature("web") and JavaScriptBridge.get_interface("lemonReady") != null:
		_web_callback = JavaScriptBridge.create_callback(_web_patch)
		JavaScriptBridge.get_interface("window").lemonReady(_web_callback)
		# Same Fixed Size as native: logical size follows the project window, not the panel size.
		_match_editor()
		# Let the browser's requestAnimationFrame drive the rate (follows the display: 60/120).
		Engine.max_fps = _target_fps()
		set_process(false)
		# Remember each scene as it starts, so scene edits are patched in place (no reload).
		get_tree().node_added.connect(_remember_scene)
		get_tree().node_added.connect(_on_level_added)
		_remember_tree(get_tree().root)
		if get_tree().current_scene != null:
			_baseline_later(get_tree().current_scene)
		return
	var port := -1
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--lemon-port="):
			port = int(a.substr(13))
		elif a == "--lemon-detached":
			detached = true
	if port < 0:
		queue_free()
		return
	# Match the monitor: max_fps = display refresh (60 Hz → 60, 120 Hz → 120). A fixed 120
	# made 60 Hz displays miss frames, so follow the real rate instead.
	_fps = _target_fps()
	_match_editor()
	process_mode = Node.PROCESS_MODE_ALWAYS # keep listening while the game is paused
	udp.bind(port, "127.0.0.1")
	_track_scenes()
	_restore_saved_state()
	# vsync keeps frames aligned to the monitor on a real window. Skip it when embedded: the
	# host compositor presents our layer, so poking the swap chain stalls it. After bind so
	# nothing here can delay the studio connecting.
	if DisplayServer.get_name() != "embedded":
		DisplayServer.window_set_vsync_mode(DisplayServer.VSYNC_ENABLED)
	_announce_ready()
	if detached:
		return # own OS window: decorations, focus and input stay with the game
	var w := get_window()
	forwarded = OS.get_name() == "macOS"
	if DisplayServer.get_name() == "embedded":
		pass # drawn inside Lemon Studio: no window to tweak
	elif forwarded:
		w.borderless = true
		w.unfocusable = true
		w.mouse_passthrough = true
	else:
		# Windows will re-parent this native window into the studio viewport.
		# Remove decorations early to avoid a black/captioned frame during attach.
		w.borderless = true

# The studio keeps the window hidden while Godot boots (no empty boot screen): tell it once the
# game has drawn a real frame.
func _announce_ready() -> void:
	await get_tree().process_frame
	await RenderingServer.frame_post_draw
	print("[LemonReady]")

func _process(d: float) -> void:
	_poll_changes(d)
	for task in rec_tasks.duplicate():
		if WorkerThreadPool.is_task_completed(task):
			WorkerThreadPool.wait_for_task_completion(task)
			rec_tasks.erase(task)
	if rec_dir != "" and rec_tasks.size() < 2:
		var tick := floori((Time.get_ticks_usec() - rec_started) * rec_fps / 1000000.0)
		if tick > rec_tick:
			rec_tick = tick
			_grab(rec_dir, tick)
	# A stuck editor used to enqueue a resize per tick. Applying every one freezes Godot.
	# Commands always run. Motion and resizes collapse to the newest few.
	var bounds: Variant = null
	var inputs: Array = []
	var guard := 0
	while udp.get_available_packet_count() > 0 and guard < 200:
		guard += 1
		var m = JSON.parse_string(udp.get_packet().get_string_from_utf8())
		if typeof(m) != TYPE_DICTIONARY:
			continue
		if m.has("cmd"):
			_command(m)
		elif m.has("input"):
			if inputs.size() == 8:
				inputs.pop_front()
			inputs.append(m)
		else:
			bounds = m
	if not detached:
		for ev in inputs:
			if forwarded:
				_inject(ev["input"])
		if bounds is Dictionary:
			_apply_bounds(bounds)

var _frame := ""

func _apply_bounds(m: Dictionary) -> void:
	var show := bool(m.get("visible", true))
	var sig := "%s,%s,%s,%s,%s,%s" % [m.get("x"), m.get("y"), m.get("w"), m.get("h"), show, m.get("top")]
	if sig == _frame:
		return
	_frame = sig
	var w := get_window()
	w.size = Vector2i(int(m.get("w", 640)), int(m.get("h", 360)))
	# macOS won't hide a main window: park it off-screen and drop it behind instead.
	w.position = Vector2i(int(m.get("x", 0)), int(m.get("y", 0))) if show else Vector2i(-30000, -30000)
	w.always_on_top = show and bool(m.get("top", false))
	w.visible = show or OS.get_name() == "macOS"
	if show:
		_fps = _target_fps() # re-target in case the window moved to another monitor
	Engine.max_fps = _fps if show else 5
	if show:
		_match_editor()

func _target_fps() -> int:
	# Cap frames at the current monitor's refresh so the game runs at its rate (60 or 120).
	var hz := DisplayServer.screen_get_refresh_rate(DisplayServer.window_get_current_screen())
	if hz <= 0.0:
		hz = DisplayServer.screen_get_refresh_rate() # primary screen fallback
	# Unknown refresh = embedded native: there is NO vsync here (skipped for embedded) and NO rAF
	# (web only), so 0 would render uncapped and peg the GPU, freezing the host studio. Cap to 60.
	return int(round(hz)) if hz > 0.0 else 60

func _match_editor() -> void:
	# Keep the game's logical size at the project resolution, but render it at the real device
	# resolution so it stays crisp on 2K/4K screens (CANVAS_ITEMS), and KEEP the aspect so it
	# always fits — fullscreen, panel or detached — with letterbox bars instead of cropping or
	# stretching. Applies to the embedded Mac layer too (fullscreen used to crop there).
	var w := get_window()
	var size := Vector2i(
		int(ProjectSettings.get_setting("display/window/size/viewport_width", 1152)),
		int(ProjectSettings.get_setting("display/window/size/viewport_height", 648))
	)
	# The window override (e.g. 1280×720) only sizes the OS window; the scene is still laid out
	# for the viewport (e.g. 1600×900). Using the override here cropped the game ("zoom").
	if size.x < 1 or size.y < 1:
		return
	w.content_scale_mode = Window.CONTENT_SCALE_MODE_CANVAS_ITEMS
	w.content_scale_aspect = Window.CONTENT_SCALE_ASPECT_KEEP
	w.content_scale_size = size

func _notification(what: int) -> void:
	if what == NOTIFICATION_WM_SIZE_CHANGED:
		_match_editor()

var stepping := false

# ── Restart that keeps the game where it was ──────────────────────────────────────────────
# With hot reload every change restarts Godot so all of it applies, but the player must find
# the game exactly as it was (29 life stays 29, same place, same UI). Before the restart the
# studio asks for a snapshot; on the next start the bridge goes straight to that scene and loads
# the state BEFORE _ready runs, so the level and HUD are built from it, then puts positions back.

const STATE_FILE := "res://.godot/lemon-state.json"
const _SKIP := "__lemon_skip__"

func _save_state() -> void:
	var data := _snapshot()
	if data.is_empty():
		return
	var path := ProjectSettings.globalize_path(STATE_FILE)
	var f := FileAccess.open(path + ".part", FileAccess.WRITE)
	if f == null:
		return
	f.store_string(var_to_str(data))
	f.close()
	DirAccess.rename_absolute(path + ".part", path)

func _snapshot() -> Dictionary:
	var tree := get_tree()
	var scene := tree.current_scene
	if scene == null or scene.scene_file_path == "":
		return {}
	var nodes := {}
	_dump_node(scene, scene, nodes)
	var autoloads := {}
	for child in tree.root.get_children():
		if child != scene and child != self:
			autoloads[str(child.name)] = _vars_of(child, scene)
	return {"t": Time.get_unix_time_from_system(), "scene": scene.scene_file_path, "paused": tree.paused, "nodes": nodes, "autoloads": autoloads}

func _dump_node(root: Node, node: Node, out: Dictionary) -> void:
	var rel := "." if node == root else str(root.get_path_to(node))
	var base: Variant = (_baseline.get(rel, {}) as Dictionary) if root == _baseline_scene and _baseline.has(rel) else null
	var entry := {
		"vars": _changed(_vars_of(node, root), base.get("vars") if base is Dictionary else null, rel, "v"),
		"props": _changed(_props_of(node, root), base.get("props") if base is Dictionary else null, rel, "p"),
	}
	var rt := _runtime_of(node)
	if not rt.is_empty():
		entry["rt"] = rt
	# Instanced while playing (no owner): recreated from its scene file on restore.
	if node != root and node.owner == null and node.scene_file_path != "":
		entry["spawn"] = node.scene_file_path
	out[rel] = entry
	for child in node.get_children():
		if node.owner == null and node != root and node.scene_file_path == "":
			continue # built by code: its setup builds it again
		_dump_node(root, child, out)

func _vars_of(node: Node, root: Node) -> Dictionary:
	var out := {}
	if node.get_script() == null:
		return out
	for prop in node.get_property_list():
		if (int(prop.usage) & PROPERTY_USAGE_SCRIPT_VARIABLE) == 0:
			continue
		var packed: Variant = _pack(node.get(prop.name), root)
		if not (packed is String and packed == _SKIP):
			out[str(prop.name)] = packed
	return out

# Values a file can hold: node references become paths, resources their file path.
func _pack(v: Variant, root: Node) -> Variant:
	if v is Node:
		var n := v as Node
		if not is_instance_valid(n) or not n.is_inside_tree():
			return null
		if n == root or root.is_ancestor_of(n):
			return {"$scene": "." if n == root else str(root.get_path_to(n))}
		return {"$abs": str(n.get_path())}
	if v is Resource:
		var r := v as Resource
		return {"$res": r.resource_path} if r.resource_path != "" and not r.resource_path.contains("::") else _SKIP
	if v is Object:
		return _SKIP
	if v is Array:
		var arr := []
		for e in v:
			var p: Variant = _pack(e, root)
			arr.append(null if (p is String and p == _SKIP) else p)
		return arr
	if v is Dictionary:
		var d := {}
		for k in v:
			var p: Variant = _pack(v[k], root)
			if not (p is String and p == _SKIP):
				d[k] = p
		return d
	return v

func _unpack(v: Variant, root: Node) -> Variant:
	if v is Dictionary:
		var d := v as Dictionary
		if d.size() == 1 and d.has("$scene"):
			return root.get_node_or_null(NodePath(str(d["$scene"]))) if root != null else null
		if d.size() == 1 and d.has("$abs"):
			return get_tree().root.get_node_or_null(NodePath(str(d["$abs"]).trim_prefix("/root/")))
		if d.size() == 1 and d.has("$res"):
			return load(str(d["$res"]))
		var out := {}
		for k in d:
			out[k] = _unpack(d[k], root)
		return out
	if v is Array:
		var arr := []
		for e in v:
			arr.append(_unpack(e, root))
		return arr
	return v

# True when a saved value holds only plain data (numbers, text, vectors, lists of those…),
# no reference to a node or resource.
func _is_plain(v: Variant) -> bool:
	if v is Dictionary:
		var d := v as Dictionary
		if d.size() == 1 and (d.has("$scene") or d.has("$abs") or d.has("$res")):
			return false
		for k in d:
			if not _is_plain(d[k]):
				return false
		return true
	if v is Array:
		for e in v:
			if not _is_plain(e):
				return false
	return true

# Every reference in the saved value found its node/resource again.
func _resolved(raw: Variant, v: Variant) -> bool:
	if raw is Dictionary and (raw as Dictionary).size() == 1 and ((raw as Dictionary).has("$scene") or (raw as Dictionary).has("$abs") or (raw as Dictionary).has("$res")):
		return v != null
	if raw is Array and v is Array and (raw as Array).size() == (v as Array).size():
		for i in (raw as Array).size():
			if not _resolved(raw[i], v[i]):
				return false
	if raw is Dictionary and v is Dictionary:
		for k in raw:
			if not _resolved(raw[k], (v as Dictionary).get(k)):
				return false
	return true

# plain_only: before _ready, load only plain data; references to nodes the game builds in code
# (sounds, panels…) do not exist yet and must not be cleared to null, or its setup breaks.
func _apply_vars(node: Node, vars: Dictionary, root: Node, plain_only := false) -> void:
	for key in vars:
		if not (str(key) in node):
			continue
		var raw: Variant = vars[key]
		if plain_only and not _is_plain(raw):
			continue
		var v: Variant = _unpack(raw, root)
		# A reference that did not find its node keeps whatever the game set up instead.
		if not _resolved(raw, v):
			continue
		var cur: Variant = node.get(key)
		# Fill typed arrays/dictionaries in place so their element types are kept.
		if cur is Array and v is Array:
			(cur as Array).clear()
			for e in v:
				(cur as Array).append(e)
		elif cur is Dictionary and v is Dictionary:
			(cur as Dictionary).clear()
			(cur as Dictionary).merge(v)
		else:
			node.set(key, v)

var _restore_data: Dictionary = {}
var _restore_done := false

func _restore_saved_state() -> void:
	var path := ProjectSettings.globalize_path(STATE_FILE)
	if not FileAccess.file_exists(path):
		return
	var data: Variant = str_to_var(FileAccess.get_file_as_string(path))
	DirAccess.remove_absolute(path)
	if not data is Dictionary or Time.get_unix_time_from_system() - float(data.get("t", 0)) > 120.0:
		return
	_restore_data = data
	_restore_done = false
	_restore_active = true
	# Global state first (plain data only): the scene may read it in its _ready.
	var autoloads: Dictionary = data.get("autoloads", {})
	for name in autoloads:
		var auto := get_tree().root.get_node_or_null(NodePath(str(name)))
		if auto != null:
			_apply_vars(auto, autoloads[name], null, true)
	# Fast path: Lemon Studio starts Godot straight into the saved scene. Catch it as it enters
	# the tree, before its _ready, and load the saved values into it: no intro, no second load.
	get_tree().node_added.connect(_on_restore_node_added)
	_restore_fallback.call_deferred()

func _on_restore_node_added(node: Node) -> void:
	if _restore_done or node.get_parent() != get_tree().root or node.scene_file_path != str(_restore_data.get("scene", "")):
		return
	_restore_done = true
	get_tree().node_added.disconnect(_on_restore_node_added)
	var nodes: Dictionary = _restore_data.get("nodes", {})
	for rel: String in nodes:
		var n := node if rel == "." else node.get_node_or_null(NodePath(rel))
		if n != null:
			_apply_vars(n, (nodes[rel] as Dictionary).get("vars", {}), node, true)
	_finish_restore.call_deferred(node)

# Started on another scene (older studio, or the game changed scenes itself): replace it.
func _restore_fallback() -> void:
	var tree := get_tree()
	await tree.process_frame
	await tree.process_frame
	if _restore_done:
		return
	_restore_done = true
	if tree.node_added.is_connected(_on_restore_node_added):
		tree.node_added.disconnect(_on_restore_node_added)
	_rebuild_with_state()

func _soft_restart() -> void:
	var data := _snapshot()
	if data.is_empty() or _restore_active:
		return
	_restore_data = data
	_restore_done = true
	_restore_active = true
	_rebuild_with_state()

# Rebuild the current scene from its file with the saved state (_restore_data) loaded into it.
func _rebuild_with_state() -> void:
	var tree := get_tree()
	var packed := load(str(_restore_data.get("scene", ""))) as PackedScene
	if packed == null:
		_restore_active = false
		print("[LemonRestored]")
		return
	var fresh := packed.instantiate()
	var nodes: Dictionary = _restore_data.get("nodes", {})
	for rel: String in nodes:
		var n := fresh if rel == "." else fresh.get_node_or_null(NodePath(rel))
		if n != null:
			_apply_vars(n, (nodes[rel] as Dictionary).get("vars", {}), fresh, true)
	var old := tree.current_scene
	if old != null:
		tree.root.remove_child(old)
		old.queue_free()
	tree.root.add_child(fresh)
	tree.current_scene = fresh
	_finish_restore(fresh)

# After _ready: things spawned while playing, references to live nodes, positions, pause.
func _finish_restore(scene: Node) -> void:
	var tree := get_tree()
	await tree.process_frame
	if not is_instance_valid(scene):
		_restore_active = false
		print("[LemonRestored]")
		return
	var nodes: Dictionary = _restore_data.get("nodes", {})
	for rel: String in nodes:
		var e: Dictionary = nodes[rel]
		if e.has("spawn") and scene.get_node_or_null(NodePath(rel)) == null:
			var parent := scene.get_node_or_null(NodePath(rel.get_base_dir() if rel.get_base_dir() != "" else "."))
			var scene_file := load(str(e["spawn"])) as PackedScene
			if parent != null and scene_file != null:
				var inst := scene_file.instantiate()
				inst.name = rel.get_file()
				parent.add_child(inst)
	# The level as the new code set it up: future snapshots compare against this.
	_take_baseline(scene)
	_restored_keys = {}
	for rel: String in nodes:
		var e: Dictionary = nodes[rel]
		for k in e.get("vars", {}):
			_restored_keys[rel + "\tv\t" + str(k)] = true
		for k in e.get("props", {}):
			_restored_keys[rel + "\tp\t" + str(k)] = true
	var autoloads: Dictionary = _restore_data.get("autoloads", {})
	for name in autoloads:
		var auto := tree.root.get_node_or_null(NodePath(str(name)))
		if auto != null:
			_apply_vars(auto, autoloads[name], scene)
	for rel: String in nodes:
		var n := scene if rel == "." else scene.get_node_or_null(NodePath(rel))
		if n == null:
			continue
		var e: Dictionary = nodes[rel]
		_apply_vars(n, e.get("vars", {}), scene)
		_apply_props(n, e.get("props", {}), scene)
		var motion: Dictionary = e.get("motion", {}) # snapshots from older bridges
		for key in motion:
			if str(key) in n:
				n.set(key, motion[key])
		_apply_runtime(n, e.get("rt", {}))
	tree.paused = bool(_restore_data.get("paused", false))
	_restore_active = false
	# Tells Lemon Studio the game is back where it was: it can show the window again.
	print("[LemonRestored]")

func _command(m: Dictionary) -> void:
	match str(m.get("cmd", "")):
		"save_state":
			_save_state()
		"reload_scene":
			get_tree().call_deferred("reload_current_scene")
		"pause":
			get_tree().paused = bool(m.get("on", true))
		"step":
			get_tree().paused = false
			stepping = true
		"record":
			if bool(m.get("on", false)):
				var dir := str(m.get("dir", ""))
				if dir == "" or dir.find("..") >= 0:
					return
				DirAccess.make_dir_recursive_absolute(dir)
				rec_fps = clampf(float(m.get("fps", 40)), 1.0, 60.0)
				rec_started = Time.get_ticks_usec()
				rec_tick = -1
				rec_n = 0
				rec_files.clear()
				rec_dir = dir
				if rec_view == null:
					rec_view = SubViewport.new()
					rec_view.size = Vector2i(1280, 720)
					rec_view.disable_3d = true
					rec_view.render_target_update_mode = SubViewport.UPDATE_DISABLED
					var rect := TextureRect.new()
					rect.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
					rect.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
					rect.texture = get_viewport().get_texture()
					rect.size = Vector2(rec_view.size)
					rec_view.add_child(rect)
					add_child(rec_view)
			else:
				rec_dir = ""
				if rec_view != null:
					rec_view.queue_free()
					rec_view = null
		"screenshot":
			# "tmp": absolute temp file chosen by Lemon Studio (copied to the clipboard, then deleted).
			var tmp := str(m.get("tmp", ""))
			var path := tmp if tmp.ends_with(".png") and tmp.find("..") < 0 else ProjectSettings.globalize_path("res://" + str(m.get("path", "screenshots/captura.png")).replace("..", ""))
			DirAccess.make_dir_recursive_absolute(path.get_base_dir())
			await RenderingServer.frame_post_draw
			var tmp_path := path + ".part.png"
			var img := get_viewport().get_texture().get_image()
			# "thumb": small JPEG preview (a few ms) instead of a full-size PNG, which takes
			# hundreds of ms to encode and freezes the game while Lemon Studio waits for it.
			var thumb := int(m.get("thumb", 0))
			var saved := ERR_UNAVAILABLE
			if thumb > 0 and img.get_width() > thumb:
				img.resize(thumb, maxi(1, int(img.get_height() * thumb / float(img.get_width()))), Image.INTERPOLATE_BILINEAR)
				saved = img.save_jpg(tmp_path, 0.8)
			else:
				saved = img.save_png(tmp_path)
			if saved == OK:
				DirAccess.rename_absolute(tmp_path, path)

func _physics_process(_d: float) -> void:
	if stepping:
		stepping = false
		get_tree().paused = true

# e = {t: "key"|"mb"|"mm", ...}; mouse x/y are 0..1 of the window.
func _inject(e: Dictionary) -> void:
	var size := Vector2(get_window().size)
	match str(e.get("t", "")):
		"key":
			var code := OS.find_keycode_from_string(str(e.get("k", "")))
			if code == KEY_NONE:
				return
			var k := InputEventKey.new()
			k.keycode = code
			k.physical_keycode = code
			k.pressed = bool(e.get("p", false))
			k.echo = bool(e.get("r", false))
			k.shift_pressed = bool(e.get("s", false))
			k.ctrl_pressed = bool(e.get("c", false))
			k.alt_pressed = bool(e.get("a", false))
			var u := str(e.get("u", ""))
			if u.length() == 1:
				k.unicode = u.unicode_at(0)
			Input.parse_input_event(k)
		"mb":
			var b := InputEventMouseButton.new()
			b.position = Vector2(float(e.get("x", 0)), float(e.get("y", 0))) * size
			b.global_position = b.position
			b.button_index = int(e.get("b", 1)) as MouseButton
			b.pressed = bool(e.get("p", false))
			Input.parse_input_event(b)
		"mm":
			var mm := InputEventMouseMotion.new()
			mm.position = Vector2(float(e.get("x", 0)), float(e.get("y", 0))) * size
			mm.global_position = mm.position
			Input.parse_input_event(mm)

# Scale on the GPU. Never wait for disk writes on the render thread.
func _grab(dir: String, tick: int) -> void:
	# Bound raw disk use if the encoder falls behind.
	if rec_files.size() >= 12:
		if FileAccess.file_exists(rec_files[0]):
			return
		rec_files.pop_front()
	rec_view.render_target_update_mode = SubViewport.UPDATE_ONCE
	await RenderingServer.frame_post_draw
	if dir != rec_dir or rec_view == null:
		return
	var img := rec_view.get_texture().get_image()
	if img == null or img.is_empty():
		return
	var task := WorkerThreadPool.add_task(_write_frame.bind(img, dir, rec_n, tick))
	rec_files.append(dir.path_join("f%08d_%d.rgb" % [rec_n, tick]))
	rec_tasks.append(task)
	rec_n += 1

static func _write_frame(img: Image, dir: String, n: int, tick: int) -> void:
	if img.get_format() != Image.FORMAT_RGB8:
		img.convert(Image.FORMAT_RGB8)
	var tmp := dir.path_join("f%08d.part" % n)
	var f := FileAccess.open(tmp, FileAccess.WRITE)
	if f == null:
		return
	f.store_buffer(img.get_data())
	f.close()
	DirAccess.rename_absolute(tmp, dir.path_join("f%08d_%d.rgb" % [n, tick]))
