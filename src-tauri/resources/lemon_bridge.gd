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
	_report(ok, path)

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

func _mirror_script(path: String, source: String) -> void:
	if OS.has_feature("web"):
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
	if created:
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
	_queue_scene_reload()
	return true

func _hot_packed(path: String, source: String) -> bool:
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
	if OS.has_feature("web"):
		_swaps[path] = packed
	_queue_scene_reload()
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
	loaded.emit_changed()
	if not OS.has_feature("web"):
		_queue_scene_reload()
	return true

func _hot_binary(path: String, b64: String) -> bool:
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
	if loaded is PackedScene and OS.has_feature("web"):
		_swaps[path] = loaded
	if loaded is PackedScene or not OS.has_feature("web"):
		_queue_scene_reload()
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
	# vsync keeps frames aligned to the monitor on a real window. Skip it when embedded: the
	# host compositor presents our layer, so poking the swap chain stalls it. After bind so
	# nothing here can delay the studio connecting.
	if DisplayServer.get_name() != "embedded":
		DisplayServer.window_set_vsync_mode(DisplayServer.VSYNC_ENABLED)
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
	# Still unknown (embedded/web): 0 = unlimited, capped by vsync / rAF to the display anyway.
	return int(round(hz)) if hz > 0.0 else 0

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
	var ow := int(ProjectSettings.get_setting("display/window/size/window_width_override", 0))
	var oh := int(ProjectSettings.get_setting("display/window/size/window_height_override", 0))
	if ow > 0 and oh > 0:
		size = Vector2i(ow, oh)
	if size.x < 1 or size.y < 1:
		return
	w.content_scale_mode = Window.CONTENT_SCALE_MODE_CANVAS_ITEMS
	w.content_scale_aspect = Window.CONTENT_SCALE_ASPECT_KEEP
	w.content_scale_size = size

func _notification(what: int) -> void:
	if what == NOTIFICATION_WM_SIZE_CHANGED:
		_match_editor()

var stepping := false

func _command(m: Dictionary) -> void:
	match str(m.get("cmd", "")):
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
			if get_viewport().get_texture().get_image().save_png(tmp_path) == OK:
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
