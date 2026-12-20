extends Node
# Lemon Engine bridge: lets the host app position/size this game window over UDP.
# On macOS the window never takes focus (Stage Manager would hide the editor):
# the editor captures mouse/keyboard over its viewport and forwards them here.
var udp := PacketPeerUDP.new()
var forwarded := false
# Recording: raw frames written into rec_dir every 1/rec_fps s (Lemon Engine encodes them to MP4 live).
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
	var path := str(patch.get("path", ""))
	if not path.begins_with("res://") or path.contains("..") or path.begins_with("res://addons/lemon_bridge/"):
		return
	var resource: Resource = ResourceLoader.get_cached_ref(path)
	var ok: bool = false
	var source := str(patch.get("source", ""))
	if resource is GDScript:
		var script := resource as GDScript
		var previous := script.source_code
		script.source_code = source
		ok = script.reload(true) == OK
		if not ok:
			script.source_code = previous
			script.reload(true)
	elif resource is Shader:
		(resource as Shader).code = source
		ok = true
	elif resource is Texture2D:
		var image := Image.new()
		var bytes := Marshalls.base64_to_raw(source)
		var err: Error = FAILED
		match path.get_extension().to_lower():
			"png": err = image.load_png_from_buffer(bytes)
			"jpg", "jpeg": err = image.load_jpg_from_buffer(bytes)
			"webp": err = image.load_webp_from_buffer(bytes)
		if err == OK and image.get_size() == Vector2i((resource as Texture2D).get_size()):
			var rid := RenderingServer.texture_2d_create(image)
			if rid.is_valid():
				RenderingServer.texture_replace((resource as Texture2D).get_rid(), rid)
				resource.emit_changed()
				ok = true
	var result := ("[LemonLive] " if ok else "[LemonPending] ") + path
	if OS.has_feature("web") and JavaScriptBridge.get_interface("lemonReady") != null:
		JavaScriptBridge.get_interface("window").parent.postMessage(result, "*")
	else:
		print(result)

func _ready() -> void:
	if OS.has_feature("web") and JavaScriptBridge.get_interface("lemonReady") != null:
		_web_callback = JavaScriptBridge.create_callback(_web_patch)
		JavaScriptBridge.get_interface("window").lemonReady(_web_callback)
		set_process(false)
		return
	var port := -1
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--lemon-port="):
			port = int(a.substr(13))
	if port < 0:
		queue_free()
		return
	var w := get_window()
	forwarded = OS.get_name() == "macOS"
	if DisplayServer.get_name() == "embedded":
		pass # drawn inside Lemon Engine: no window to tweak
	elif forwarded:
		w.borderless = true
		w.unfocusable = true
		w.mouse_passthrough = true
	else:
		# Windows will re-parent this native window into the studio viewport.
		# Remove decorations early to avoid a black/captioned frame during attach.
		w.borderless = true
	process_mode = Node.PROCESS_MODE_ALWAYS # keep listening while the game is paused
	udp.bind(port, "127.0.0.1")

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
	while udp.get_available_packet_count() > 0:
		var m = JSON.parse_string(udp.get_packet().get_string_from_utf8())
		if typeof(m) != TYPE_DICTIONARY:
			continue
		if m.has("cmd"):
			_command(m)
			continue
		if m.has("input"):
			if forwarded:
				_inject(m["input"])
			continue
		var w := get_window()
		var show := bool(m.get("visible", true))
		w.size = Vector2i(int(m.get("w", 640)), int(m.get("h", 360)))
		# macOS won't hide a main window: park it off-screen and drop it behind instead.
		w.position = Vector2i(int(m.get("x", 0)), int(m.get("y", 0))) if show else Vector2i(-30000, -30000)
		w.always_on_top = show and bool(m.get("top", false))
		w.visible = show or OS.get_name() == "macOS"
		Engine.max_fps = 0 if show else 5

var stepping := false

func _command(m: Dictionary) -> void:
	match str(m.get("cmd", "")):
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
			# "tmp": absolute temp file chosen by Lemon Engine (copied to the clipboard, then deleted).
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
