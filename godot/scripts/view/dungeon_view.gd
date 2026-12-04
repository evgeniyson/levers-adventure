extends Node3D
## Presentation only: one cell is two metres, GLB front is +Z.
const CELL := 2.0
const SIDE := [Vector2i.UP, Vector2i.RIGHT, Vector2i.DOWN, Vector2i.LEFT]
const WALLS := {"#":"Brick","M":"MossBrick","K":"Skulls","R":"Cave","E":"Mine","X":"Cursed"}
const SECRETS := {"S":"Brick","V":"MossBrick","Z":"Skulls","Q":"Cave","W":"Mine","Y":"Cursed"}
const FLOORS := {".":"Cobble","_":"Cobble","b":"Bones",",":"Dirt",":":"Cave","~":"Cursed","S":"Cobble","V":"Cobble","Z":"Bones","Q":"Cave","W":"Dirt","Y":"Cursed"}
const THEMES := {"Brick":Color("#655365"),"MossBrick":Color("#526249"),"Skulls":Color("#75676b"),"Cave":Color("#5b657a"),"Mine":Color("#765749"),"Cursed":Color("#624368"),"Cobble":Color("#605e6e"),"Bones":Color("#796a5d"),"Dirt":Color("#725444"),"Stone":Color("#49465d")}
const DIR := "res://assets/"
const FIXTURES := {"lever":"lever","button":"button","plate":"plate","trap":"spikes","spikes":"spikes","stairs":"stairs","chest":"chest"}

var run
var camera: Camera3D
var fixed: Node3D
var dynamic: Node3D
var fire: Node3D
var party_lamp: OmniLight3D
var wall_lights: Array[OmniLight3D] = []
var torches: Array = []
var shape_cache: Dictionary = {}
var resources: Dictionary = {}
var dynamic_views: Dictionary = {}
var active_tween: Tween
var rng_phase := 0.0
var geometry_built := false

func _ready() -> void:
	var world := WorldEnvironment.new()
	var env := Environment.new()
	env.background_mode = Environment.BG_COLOR
	env.background_color = Color("#101222")
	env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.ambient_light_color = Color("#7476a1")
	env.ambient_light_energy = 0.24
	env.fog_enabled = true
	env.fog_light_color = Color("#141326")
	env.fog_density = 0.055
	world.environment = env
	add_child(world)
	camera = Camera3D.new()
	camera.current = true
	camera.fov = 70.0
	camera.near = 0.06
	camera.far = 32.0
	add_child(camera)
	party_lamp = _lamp(Color("#ffd0ac"), 0.34, 7.3)
	camera.add_child(party_lamp)
	party_lamp.position = Vector3(0, 0.12, -0.18)
	for i in range(3):
		var light := _lamp(Color("#ff954d"), 0.81, 6.2)
		wall_lights.append(light)
		add_child(light)
		light.hide()

func _lamp(color: Color, energy: float, reach: float) -> OmniLight3D:
	var light := OmniLight3D.new()
	light.light_color = color
	light.light_energy = energy
	light.omni_range = reach
	light.omni_attenuation = 1.52
	light.shadow_enabled = false
	return light

func _process(delta: float) -> void:
	rng_phase += delta
	party_lamp.light_energy = 0.34 + 0.021 * sin(rng_phase * 10.1)
	for i in range(wall_lights.size()):
		wall_lights[i].light_energy = 0.78 + 0.095 * sin(rng_phase * (9.5 + i) + i * 2.3)
	for node in dynamic_views.values():
		if is_instance_valid(node) and node.has_meta("spin"):
			node.rotation.y += delta * 0.95

func bind(state) -> void:
	run = state
	if is_instance_valid(fixed):
		fixed.free()
	if is_instance_valid(dynamic):
		dynamic.free()
	if is_instance_valid(fire):
		fire.free()
	fixed = Node3D.new()
	dynamic = Node3D.new()
	fire = Node3D.new()
	add_child(fixed)
	add_child(dynamic)
	add_child(fire)
	dynamic_views.clear()
	torches.clear()
	_build_tiles()
	_build_torches()
	geometry_built = true
	sync(true)

func _cell(p: Vector2i) -> Vector3:
	return Vector3(p.x * CELL, 0, p.y * CELL)

func _heading(raw: Variant, fallback := 0) -> int:
	if raw is int or raw is float:
		return posmod(int(raw), 4)
	return {"N":0,"E":1,"S":2,"W":3,"n":0,"e":1,"s":2,"w":3}.get(str(raw), fallback)

func _turn(offset: Vector2i) -> float:
	return atan2(float(offset.x), float(offset.y))

func _char_here(x: int, y: int) -> String:
	if y < 0 or y >= run.map.size():
		return "#"
	var row: String = run.map[y]
	if x < 0 or x >= row.length():
		return "#"
	return row[x]

func _variant(p: Vector2i, salt := 0) -> String:
	return ["A","B","C"][posmod(p.x * 17 + p.y * 37 + p.x * p.y * 11 + salt * 31, 3)]

func _asset(path: String) -> PackedScene:
	if not resources.has(path):
		resources[path] = load(DIR + path) if ResourceLoader.exists(DIR + path, "PackedScene") else null
	return resources[path]

func _mesh_parts(node: Node, xf: Transform3D, entries: Array) -> void:
	if node is Node3D:
		xf *= node.transform
	if node is MeshInstance3D and node.mesh != null:
		entries.append({"mesh":node.mesh,"xf":xf})
	for child in node.get_children():
		_mesh_parts(child, xf, entries)

func _parts(path: String, family: String, shape: String) -> Array:
	if shape_cache.has(path):
		return shape_cache[path]
	var parts: Array = []
	var packed := _asset(path)
	if packed != null:
		var model := packed.instantiate()
		_mesh_parts(model, Transform3D.IDENTITY, parts)
		model.free()
	if parts.is_empty():
		var box := BoxMesh.new()
		box.size = Vector3(2, 2, 0.23) if shape == "wall" else Vector3(2, 0.12, 2)
		var offset := Vector3(0, 1, -0.115) if shape == "wall" else Vector3(0, -0.06, 0)
		if shape == "corner":
			box.size = Vector3(0.30, 2, 0.30)
			offset = Vector3(0, 1, 0)
		if shape == "ceil":
			offset.y = 0.06
		box.material = _mat(THEMES.get(family, THEMES["Stone"]))
		parts.append({"mesh":box,"xf":Transform3D(Basis.IDENTITY, offset)})
	shape_cache[path] = parts
	return parts

func _mat(c: Color, glow := false) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = c
	m.roughness = 0.92
	m.texture_filter = BaseMaterial3D.TEXTURE_FILTER_NEAREST
	if glow:
		m.emission_enabled = true
		m.emission = c
		m.emission_energy_multiplier = 1.2
	return m

func _place_batch(buckets: Dictionary, tile: Vector2i, family: String, shape: String, xf: Transform3D, salt := 0) -> void:
	var prefix: String = {"wall":"Wall","floor":"Floor","ceil":"Ceil","corner":"Corner"}[shape]
	var key := "%s_%s_%s" % [prefix, family, "A" if shape == "corner" else _variant(tile, salt)]
	var name := "env/modules/" + key + ".glb"
	var chunk := Vector2i(tile.x / 12, tile.y / 12)
	var batch_key := "%s:%s:%s" % [chunk.x,chunk.y,name]
	if not buckets.has(batch_key):
		buckets[batch_key] = {"parts":_parts(name, family, shape),"transforms":[]}
	buckets[batch_key].transforms.append(xf)

func _build_tiles() -> void:
	var buckets: Dictionary = {}
	var stairs: Dictionary = {}
	for o in run.objects.values():
		if o.get("type") == "stairs":
			stairs[Vector2i(o.x, o.y)] = true
	for y in range(run.map.size()):
		var row: String = run.map[y]
		for x in range(row.length()):
			var c := row[x]
			if not FLOORS.has(c):
				continue
			var p := Vector2i(x,y)
			var pos := _cell(p)
			var rot := Basis(Vector3.UP, PI * 0.5 * posmod(x * 13 + y * 7, 4))
			if not stairs.has(p):
				_place_batch(buckets,p,FLOORS[c],"floor",Transform3D(rot,pos),2)
			_place_batch(buckets,p,"Beams" if c in [",","W"] else "Stone","ceil",Transform3D(rot,pos + Vector3.UP * 2.0),7)
			for i in range(4):
				var side: Vector2i = SIDE[i]
				var v := _char_here(x + side.x, y + side.y)
				if WALLS.has(v):
					var normal := -side
					_place_batch(buckets,p,WALLS[v],"wall",Transform3D(Basis(Vector3.UP,_turn(normal)),pos + Vector3(side.x,0,side.y)),i)
			for i in range(4):
				var s1: Vector2i = SIDE[i]
				var s2: Vector2i = SIDE[(i + 1) % 4]
				var mixed: Vector2i = s1 + s2
				if FLOORS.has(_char_here(x+s1.x,y+s1.y)) and FLOORS.has(_char_here(x+s2.x,y+s2.y)) and WALLS.has(_char_here(x+mixed.x,y+mixed.y)):
					_place_batch(buckets,p,"Stone","corner",Transform3D(Basis.IDENTITY,pos + Vector3(mixed.x,0,mixed.y)),i)
	for b in buckets.values():
		for part in b.parts:
			var mm := MultiMesh.new()
			mm.transform_format = MultiMesh.TRANSFORM_3D
			mm.mesh = part.mesh
			mm.instance_count = b.transforms.size()
			for i in range(b.transforms.size()):
				mm.set_instance_transform(i, b.transforms[i] * part.xf)
			var inst := MultiMeshInstance3D.new()
			inst.multimesh = mm
			inst.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
			fixed.add_child(inst)

func _primitive(parent: Node3D, size: Vector3, pos: Vector3, c: Color, glow := false) -> MeshInstance3D:
	var mesh := BoxMesh.new()
	mesh.size = size
	mesh.material = _mat(c, glow)
	var inst := MeshInstance3D.new()
	inst.mesh = mesh
	inst.position = pos
	parent.add_child(inst)
	return inst

func _put_model(parent: Node3D, path: String) -> bool:
	var asset := _asset(path)
	if asset == null:
		return false
	parent.add_child(asset.instantiate())
	return true

func _make_fixture(parent: Node3D, id: String) -> void:
	if _put_model(parent, "props/models/" + id + ".glb"):
		return
	match id:
		"door","portcullis":
			for x in [-0.88, 0.88]:
				_primitive(parent,Vector3(0.22,2.0,0.30),Vector3(x,1,0),Color("#535065"))
			var leaf := Node3D.new()
			leaf.name = "Leaf"
			parent.add_child(leaf)
			for x in range(7):
				_primitive(leaf,Vector3(0.19 if id == "door" else 0.09,1.85,0.16),Vector3((x-3)*0.245,0.96,0),Color("#725144") if id=="door" else Color("#646476"))
		"chest":
			_primitive(parent,Vector3(0.95,0.38,0.55),Vector3(0,0.20,0),Color("#744f3d"))
			var lid := _primitive(parent,Vector3(0.99,0.14,0.57),Vector3(0,0.46,0),Color("#9a6945"))
			lid.name = "Leaf"
			_primitive(parent,Vector3(0.14,0.12,0.05),Vector3(0,0.37,0.30),Color("#bd8b52"))
		"stairs":
			for i in range(6):
				_primitive(parent,Vector3(1.72,0.16,0.34),Vector3(0,-0.13-i*0.16,-0.84+i*0.33),Color("#5b5562"))
		"torch":
			_primitive(parent,Vector3(0.12,0.69,0.16),Vector3(0,1.19,0.17),Color("#765541"))
			_primitive(parent,Vector3(0.16,0.23,0.16),Vector3(0,1.60,0.17),Color("#ff864b"),true)
		"plate":
			_primitive(parent,Vector3(0.92,0.04,0.92),Vector3(0,0.03,0),Color("#666076"))
		"spikes":
			for i in range(4):
				for j in range(4):
					_primitive(parent,Vector3(0.07,0.24,0.07),Vector3((i-1.5)*0.32,0.12,(j-1.5)*0.32),Color("#656578"))
		_:
			_primitive(parent,Vector3(0.27,0.40,0.14),Vector3(0,1.10,0.07),Color("#716779"))
			_primitive(parent,Vector3(0.09,0.24,0.12),Vector3(0,1.10,0.16),Color("#b48b59"),id=="button")

func _build_torches() -> void:
	for t in run.torches:
		var p := Vector2i(t.x, t.y)
		var d: Vector2i = SIDE[_heading(t.get("side", t.get("dir",0)))]
		var mount := Node3D.new()
		fire.add_child(mount)
		mount.position = _cell(p) + Vector3(d.x,0,d.y) * 0.97
		mount.rotation.y = _turn(-d)
		var purple: bool = t.get("flame",t.get("color","")) in ["violet","purple","cursed"]
		_make_fixture(mount,"torch_cursed" if purple else "torch")
		_play_clip(mount,"flicker")
		torches.append({"node":mount,"pos":mount.position + Vector3(-d.x*0.23,1.59,-d.y*0.23),"purple":t.get("flame",t.get("color","")) in ["violet","purple","cursed"]})

func _build_object(o: Dictionary) -> Node3D:
	var n := Node3D.new()
	dynamic.add_child(n)
	var kind := str(o.get("type",""))
	var p := Vector2i(o.get("x",0),o.get("y",0))
	n.position = _cell(p)
	match kind:
		"monster":
			if not _put_model(n,"models/" + str(o.get("kind","rat")) + ".glb"):
				_primitive(n,Vector3(0.55,0.75,0.55),Vector3(0,0.47,0),Color("#8e4560"))
				_primitive(n,Vector3(0.35,0.25,0.31),Vector3(0,0.96,0),Color("#b57b74"))
		"item","loot","floor_item":
			var item_id = o.get("item", "")
			if item_id is Dictionary:
				item_id = item_id.get("id","")
			var appearance: String = str(run.items.get(item_id,{}).get("icon",item_id))
			if not _put_model(n,"items/models/" + appearance + ".glb"):
				_primitive(n,Vector3(0.21,0.19,0.19),Vector3(0,0.15,0),Color("#cba963"),true)
			n.set_meta("spin",true)
		"secret":
			var family: String = SECRETS.get(_char_here(p.x,p.y),"Brick")
			for q_raw in SIDE:
				var q: Vector2i = q_raw
				if not FLOORS.has(_char_here(p.x+q.x,p.y+q.y)):
					continue
				var face := Node3D.new()
				n.add_child(face)
				face.position = Vector3(q.x,0,q.y)
				face.rotation.y = _turn(q)
				if not _put_model(face,"env/modules/Wall_" + family + "_A.glb"):
					_primitive(face,Vector3(2,2,0.22),Vector3(0,1,-0.11),THEMES.get(family,THEMES["Stone"]))
		"door":
			n.rotation.y = PI*0.5 if o.get("axis","z") == "x" else 0.0
			_make_fixture(n,"portcullis" if o.get("kind") == "gate" else "door")
		_:
			var fixture: String = FIXTURES.get(kind, "")
			if fixture.is_empty():
				return n
			if kind in ["button","lever"]:
				var side: Vector2i = SIDE[_heading(o.get("side",o.get("dir",0)))]
				n.position += Vector3(side.x,0,side.y) * 0.97
				n.rotation.y = _turn(-side)
			elif kind in ["chest","stairs"]:
				n.rotation.y = _turn(SIDE[_heading(o.get("facing",o.get("dir",2)),2)])
			_make_fixture(n,fixture)
	n.set_meta("floor_y",n.position.y)
	return n

func _animation_node(n: Node) -> AnimationPlayer:
	if n is AnimationPlayer:
		return n
	for child in n.get_children():
		var result := _animation_node(child)
		if result != null:
			return result
	return null

func _play_clip(n: Node3D, name: String, loop := true) -> void:
	var p := _animation_node(n)
	if p == null or not p.has_animation(name) or p.current_animation == name:
		return
	if loop:
		p.get_animation(name).loop_mode = Animation.LOOP_LINEAR
	p.play(name,0.06)

func _animate_switch(n: Node3D, state: bool, instant: bool) -> void:
	if n.has_meta("open_state") and n.get_meta("open_state") == state:
		return
	n.set_meta("open_state",state)
	var p := _animation_node(n)
	if p != null:
		var list := p.get_animation_list()
		for clip in list:
			if clip == "RESET" or String(clip).ends_with("/RESET"):
				continue
			if instant:
				p.play(clip)
				p.seek(p.get_animation(clip).length if state else 0.0, true)
				p.pause()
			elif state:
				p.play(clip)
			else:
				p.play_backwards(clip)
			return
	var leaf := n.get_node_or_null("Leaf") as Node3D
	if leaf != null:
		if leaf is MeshInstance3D:
			leaf.rotation.x = -1.05 if state else 0.0
		else:
			leaf.position.y = 1.9 if state else 0.0

func sync(instant := false) -> void:
	if not geometry_built:
		return
	var pos: Vector2i = run.pos
	var f: int = run.facing
	var desired := _cell(pos) + Vector3.UP * 1.34
	var world_objects: Dictionary = run.objects
	for id in dynamic_views.keys():
		if not world_objects.has(id):
			dynamic_views[id].queue_free()
			dynamic_views.erase(id)
	for id in world_objects:
		var o: Dictionary = world_objects[id]
		var at := Vector2i(o.get("x",0),o.get("y",0))
		var inside := at.distance_squared_to(pos) < 144
		if not inside and not dynamic_views.has(id):
			continue
		if not dynamic_views.has(id):
			dynamic_views[id] = _build_object(o)
		var n: Node3D = dynamic_views[id]
		var kind := str(o.get("type",""))
		n.visible = inside and (not o.get("dead",false) or kind=="monster")
		if kind=="monster" and bool(o.get("dead",false)):
			if not n.has_meta("dead"):
				n.set_meta("dead",true)
				_play_clip(n,"death",false)
				var fade := n.create_tween()
				fade.tween_interval(0.65)
				fade.tween_callback(n.hide)
			else:
				n.visible = false
			continue
		if kind in ["trap","spikes"] and int(o.get("fired",0)) > int(n.get_meta("fired",0)):
			_play_clip(n,"strike",false)
			n.set_meta("fired",o.get("fired",0))
		if kind == "secret":
			var opened := bool(o.get("open",false))
			n.position.y = -2.05 if opened else 0.0
		if kind in ["door","chest","button","lever","plate"]:
			_animate_switch(n,bool(o.get("open",o.get("on",o.get("pressed",false)))),instant)
		elif kind == "monster" and not o.get("dead",false):
			var dest := _cell(at)
			if instant or n.position.distance_to(dest) > 2.6:
				n.position = dest
			elif n.position.distance_to(dest) > 0.02:
				n.create_tween().tween_property(n,"position",dest,0.17).set_trans(Tween.TRANS_SINE)
			n.rotation.y = _turn(SIDE[_heading(o.get("facing",2),2)])
			var clip := "idle"
			for state in ["attacks","hurts","moves"]:
				var value := int(o.get(state,0))
				if clip=="idle" and value>int(n.get_meta(state,0)):
					clip={"attacks":"attack","hurts":"hurt","moves":"walk"}[state]
				n.set_meta(state,value)
			_play_clip(n,clip,clip in ["idle","walk"])
	if active_tween != null:
		active_tween.kill()
	var angle := -float(f) * PI / 2.0
	angle = camera.rotation.y + angle_difference(camera.rotation.y,angle)
	if instant:
		camera.position = desired
		camera.rotation.y = angle
	else:
		active_tween = create_tween().set_parallel(true)
		active_tween.tween_property(camera,"position",desired,0.17).set_trans(Tween.TRANS_SINE)
		active_tween.tween_property(camera,"rotation:y",angle,0.17).set_trans(Tween.TRANS_SINE)
	var pool := torches.duplicate()
	pool.sort_custom(func(a: Dictionary,b: Dictionary):return (a.pos as Vector3).distance_squared_to(desired)<(b.pos as Vector3).distance_squared_to(desired))
	for i in range(wall_lights.size()):
		var l := wall_lights[i]
		var near := pool.size() > i and (pool[i].pos as Vector3).distance_squared_to(desired) <= 144
		l.visible = near
		if near:
			l.position = pool[i].pos
			l.light_color = Color("#be8fff") if pool[i].purple else Color("#ff914d")

func pick(pixel: Vector2) -> String:
	if not geometry_built:
		return ""
	var best := 58.0
	var best_id := ""
	for id in dynamic_views:
		var o: Dictionary = run.objects.get(id,{})
		if o.get("type") in ["plate","trap","spikes","secret"] or o.get("dead",false):
			continue
		var node: Node3D = dynamic_views[id]
		var focus := node.position + Vector3.UP * (0.30 if o.get("type") in ["chest","item","loot","floor_item","stairs"] else 1.04)
		if camera.is_position_behind(focus):
			continue
		var dist := camera.unproject_position(focus).distance_to(pixel)
		if node.visible and dist < best and node.position.distance_to(camera.position) < 4.5:
			best = dist
			best_id = str(id)
	return best_id
