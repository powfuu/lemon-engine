extends Node
# Lemon Engine bridge: lets the host app position/size this game window over UDP.
# On macOS the window never takes focus (Stage Manager would hide the editor):
# the editor captures mouse/keyboard over its viewport and forwards them here.
var udp := PacketPeerUDP.new()
var forwarded := false
# Recording: raw frames written into rec_dir every 1/rec_fps s (Lemon Engine encodes them to MP4 live).
var rec_dir := ""
var rec_fps := 30.0
var rec_max_w := 1280
var rec_acc := 0.0
var rec_n := 0

func _ready() -> void:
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
	if rec_dir != "":
		rec_acc += d
		if rec_acc >= 1.0 / rec_fps:
			rec_acc = fmod(rec_acc, 1.0 / rec_fps)
			_grab()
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
				rec_fps = clampf(float(m.get("fps", 30)), 1.0, 60.0)
				rec_max_w = int(m.get("max_w", 960))
				rec_acc = 0.0
				rec_n = 0
				rec_dir = dir
			else:
				rec_dir = ""
		"screenshot":
			# "tmp": absolute temp file chosen by Lemon Engine (copied to the clipboard, then deleted).
			var tmp := str(m.get("tmp", ""))
			var path := tmp if tmp.ends_with(".png") and tmp.find("..") < 0 else ProjectSettings.globalize_path("res://" + str(m.get("path", "screenshots/captura.png")).replace("..", ""))
			DirAccess.make_dir_recursive_absolute(path.get_base_dir())
			await RenderingServer.frame_post_draw
			get_viewport().get_texture().get_image().save_png(path)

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

# One recording frame. Only the GPU readback happens on the game thread; scaling and writing raw
# RGBA bytes run on worker threads so the game keeps its frame rate while recording.
func _grab() -> void:
	var img := get_viewport().get_texture().get_image()
	if img == null or img.is_empty():
		return
	var n := rec_n
	rec_n += 1
	WorkerThreadPool.add_task(_write_frame.bind(img, rec_dir, n, rec_max_w))

static func _write_frame(img: Image, dir: String, n: int, max_w: int) -> void:
	if img.get_width() > max_w:
		img.resize(max_w, int(img.get_height() * float(max_w) / img.get_width()), Image.INTERPOLATE_BILINEAR)
	if img.get_format() != Image.FORMAT_RGBA8:
		img.convert(Image.FORMAT_RGBA8)
	var tmp := dir.path_join("f%05d.part" % n)
	var f := FileAccess.open(tmp, FileAccess.WRITE)
	if f == null:
		return
	f.store_buffer(img.get_data())
	f.close()
	DirAccess.rename_absolute(tmp, dir.path_join("f%05d_%dx%d.rgba" % [n, img.get_width(), img.get_height()]))
