extends SceneTree
## Lemon Studio: deja un modelo o una spritesheet listos para usar en el proyecto.
## godot --headless --path . --script place.gd -- <prepare|scene|sheet> <carpeta res://> <slug> <informe.json>

func _initialize() -> void:
	var a := OS.get_cmdline_user_args()
	var err := "Faltan argumentos"
	if a.size() >= 4:
		var info: Variant = JSON.parse_string(FileAccess.get_file_as_string(a[3]))
		if info is Dictionary:
			match a[0]:
				"prepare": err = prepare(a[1], a[2], info)
				"scene": err = scene(a[1], a[2], info)
				"sheet": err = sheet(a[1], a[2], info)
		else:
			err = "Informe ilegible"
	print("LEMON_OK" if err == "" else "LEMON_ERROR " + err)
	quit(0 if err == "" else 1)


## Materiales externos (editables) y animaciones en bucle, a través de las opciones de importación.
func prepare(dir: String, slug: String, info: Dictionary) -> String:
	var mats := {}
	DirAccess.make_dir_recursive_absolute(dir + "/materials")
	for m: Dictionary in info.get("materials", []):
		if m.kind in ["image", "base"]:
			continue
		var path := "%s/materials/%s.tres" % [dir, String(m.name).validate_filename()]
		var mat: Material
		if m.kind == "toon":
			mat = ShaderMaterial.new()
			mat.shader = load(dir.get_base_dir() + "/lemon_toon.gdshader")
			mat.set_shader_parameter("base", Color(m.color))
			mat.set_shader_parameter("shade", Color(m.shade))
		else:
			mat = StandardMaterial3D.new()
			mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
			mat.albedo_color = Color(m.color)
		if ResourceSaver.save(mat, path) != OK:
			return "No se pudo guardar " + path
		mats[m.name] = {"use_external/enabled": true, "use_external/path": path}
	var anims := {}
	for c: Dictionary in info.get("clips", []):
		anims[c.name] = {"settings/loop_mode": 1 if c.loop else 0}
	var file := "%s/%s.glb.import" % [dir, slug]
	var cfg := ConfigFile.new()
	if cfg.load(file) != OK:
		return "Godot no importó el .glb"
	cfg.set_value("params", "_subresources", {"materials": mats, "animations": anims})
	return "" if cfg.save(file) == OK else "No se pudo guardar " + file


func scene(dir: String, slug: String, info: Dictionary) -> String:
	var packed := load("%s/%s.glb" % [dir, slug]) as PackedScene
	if packed == null:
		return "Godot no pudo cargar el .glb"
	var path := "%s/%s.tscn" % [dir, slug]
	if ResourceLoader.exists(path):
		return ""  # ya la tiene el usuario, quizá con cambios suyos: usa el .glb nuevo sin tocarla
	var model := packed.instantiate(PackedScene.GEN_EDIT_STATE_INSTANCE) as Node3D
	model.name = "Modelo"
	var kind: String = info.kind
	var root: CollisionObject3D = CharacterBody3D.new() if kind == "character" else StaticBody3D.new()
	root.name = slug.to_pascal_case()
	root.add_child(model)
	model.owner = root
	var size: Array = info.stats.size  # Blender: x ancho, y fondo, z alto
	if kind == "environment":
		for m: MeshInstance3D in model.find_children("*", "MeshInstance3D", true, false):
			var t := Transform3D.IDENTITY
			var n: Node = m
			while n is Node3D and n != root:
				t = (n as Node3D).transform * t
				n = n.get_parent()
			collider(root, m.mesh.create_trimesh_shape(), t)
	elif kind == "character":
		var s := CapsuleShape3D.new()
		s.height = size[2]
		s.radius = size[2] * 0.16
		collider(root, s, Transform3D(Basis.IDENTITY, Vector3(0, size[2] / 2.0, 0)))
	else:
		var s := BoxShape3D.new()
		s.size = Vector3(size[0], size[2], size[1])
		collider(root, s, Transform3D(Basis.IDENTITY, Vector3(0, size[2] / 2.0, 0)))
	var player := model.find_child("AnimationPlayer", true, false) as AnimationPlayer
	if player and player.has_animation("idle"):
		root.set_editable_instance(model, true)
		player.autoplay = "idle"
	return pack(root, path)


func collider(root: Node, shape: Shape3D, t: Transform3D) -> void:
	var c := CollisionShape3D.new()
	c.name = "Colision"
	c.shape = shape
	c.transform = t
	root.add_child(c, true)
	c.owner = root


func sheet(dir: String, slug: String, info: Dictionary) -> String:
	var tex := load("%s/%s_sheet.png" % [dir, slug]) as Texture2D
	if tex == null:
		return "Godot no importó la spritesheet"
	var n := int(info.size)
	var frames := SpriteFrames.new()
	frames.remove_animation("default")
	for a: Dictionary in info.animations:
		frames.add_animation(a.name)
		frames.set_animation_speed(a.name, a.fps)
		frames.set_animation_loop(a.name, a.loop)
		for i in int(a.frames):
			var t := AtlasTexture.new()
			t.atlas = tex
			t.region = Rect2(i * n, int(a.row) * n, n, n)
			frames.add_frame(a.name, t)
	var res := "%s/%s_frames.tres" % [dir, slug]
	if ResourceSaver.save(frames, res) != OK:
		return "No se pudo guardar " + res
	var path := "%s/%s_2d.tscn" % [dir, slug]
	if ResourceLoader.exists(path):
		return ""
	var root := CharacterBody2D.new()
	root.name = slug.to_pascal_case()
	var sprite := AnimatedSprite2D.new()
	sprite.name = "Sprite"
	sprite.sprite_frames = load(res)
	sprite.animation = info.animations[0].name
	sprite.autoplay = info.animations[0].name
	sprite.offset = Vector2(0, n / 2.0 - float(info.foot))  # los pies quedan en el origen
	if info.pixel:
		sprite.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	root.add_child(sprite)
	sprite.owner = root
	var used := tex.get_image().get_region(Rect2i(0, 0, n, n)).get_used_rect()
	var s := CapsuleShape2D.new()
	s.height = maxf(4, used.size.y)
	s.radius = s.height * 0.18
	var c := CollisionShape2D.new()
	c.name = "Colision"
	c.shape = s
	c.position = Vector2(0, -s.height / 2)
	root.add_child(c)
	c.owner = root
	return pack(root, path)


func pack(root: Node, path: String) -> String:
	var p := PackedScene.new()
	var ok := p.pack(root) == OK and ResourceSaver.save(p, path) == OK
	root.free()
	return "" if ok else "No se pudo guardar " + path
