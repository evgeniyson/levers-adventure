extends Node

const DungeonRun = preload("res://scripts/core/dungeon_run.gd")
const DungeonView = preload("res://scripts/view/dungeon_view.gd")
const DungeonAudio = preload("res://scripts/view/dungeon_audio.gd")
const Hud = preload("res://scripts/ui/hud.gd")
const MOVE := ["forward","back","left","right","turn_left","turn_right"]
const KEY_ACTION := {KEY_W:"forward",KEY_UP:"forward",KEY_S:"back",KEY_DOWN:"back",KEY_A:"left",KEY_D:"right",KEY_Q:"turn_left",KEY_LEFT:"turn_left",KEY_E:"turn_right",KEY_RIGHT:"turn_right",KEY_F:"interact",KEY_SPACE:"wait",KEY_M:"map",KEY_TAB:"bag",KEY_ESCAPE:"escape"}
var run = DungeonRun.new()
var view: Node3D
var hud: CanvasLayer
var audio: Node3D
var seed := ""
var playing := false
var last_move := -1000
var held_key := ""
var held_code := 0
var repeat_at := 0
var touch_id := -1
var swiping_mouse := false
var drag_start := Vector2.ZERO
var touch_at := 0
var selected_proc := false
var selected_party: Array = []
var selected_style := ""

func _ready() -> void:
	view = DungeonView.new()
	add_child(view)
	audio = DungeonAudio.new()
	add_child(audio)
	hud = Hud.new()
	add_child(hud)
	hud.intent.connect(_enter)
	hud.start_requested.connect(_start)
	hud.sound_requested.connect(func():hud.sound_label(audio.cycle()))
	run.start_game("camp")
	hud.menu(run)
	var args := OS.get_cmdline_user_args()
	if "--smoke" in args:
		call_deferred("_smoke")
	elif "--preview" in args:
		_start("ash-vault",false,[],"")

func _start(seed_text: String, proc: bool, party_ids: Array, style: String) -> void:
	audio.stop()
	seed = seed_text
	selected_proc = proc
	selected_party = party_ids
	selected_style = style
	run.start_game(seed_text,proc,1,party_ids,style)
	last_move = -1000
	playing = true
	view.bind(run)
	hud.build(run)
	hud.sound_label(audio.label())
	hud.note([run.level_name])
	audio.start()
	_ambient()

func _ambient() -> void:
	var closest := 100.0
	for t in view.torches:
		closest = minf(closest,(t.pos as Vector3).distance_to(view.camera.position))
	audio.set_torch_distance(closest)

func _enter(action: String, args: Dictionary) -> void:
	if action=="menu":
		playing = false
		audio.stop()
		hud.menu(run,seed)
		return
	if action=="map":
		if playing and hud.mode in ["","map"]:
			hud.toggle_map()
		return
	if action=="bag":
		if playing and hud.mode in ["","bag"]:
			if hud.mode=="bag":
				hud._dismiss()
			else:
				hud._bag()
		return
	if action=="escape":
		if playing and hud.mode!="" and hud.mode!="over":
			hud._dismiss()
		elif playing:
			_enter("menu",{})
		return
	if not playing or run.dead or (hud.mode!="" and action not in ["drink","swap"]):
		return
	if action in MOVE:
		var now := Time.get_ticks_msec()
		if now - last_move < 120:
			return
		last_move = now
	var id := str(args.get("id",""))
	if action=="interact" and not id.is_empty() and run.objects.has(id):
		var o: Dictionary = run.objects[id]
		match o.get("type"):
			"monster":
				hud.note(["%s · %s/%s HP" % [o.get("name",o.get("kind","")),o.get("hp",0),o.get("maxHp",0)]])
				return
			"stairs":
				hud.note(["Шагни на лестницу, чтобы спуститься."])
				return
	var before: int = run.depth
	var events: Array = run.act(action,args)
	var messages: Array = []
	if run.depth != before:
		view.bind(run)
		messages.append(run.level_name)
	else:
		view.sync()
	for e in events:
		match e.get("type",""):
			"message":
				messages.append(e.get("text",""))
			"sound":
				audio.effect(e.get("id",""),Vector2i(e.get("x",run.pos.x),e.get("y",run.pos.y)))
			"damage":
				_flash()
			"monsterHit":
				var o: Dictionary = run.objects.get(e.get("id",""),{})
				if not o.is_empty():
					messages.append("%s: %s" % [o.get("name",o.get("kind","")), "промах" if int(e.get("amount",0))==0 else "−%d HP" % e.amount])
			"rumble":
				_flash()
			"levelUp":
				audio.effect("unlock")
	hud.refresh()
	hud.note(messages)
	_ambient()
	if run.dead:
		audio.stop()
		audio.effect("gameover")
		hud.game_over()

func _flash() -> void:
	var c := ColorRect.new()
	c.color = Color("#641c3660")
	c.mouse_filter = Control.MOUSE_FILTER_IGNORE
	hud.base.add_child(c)
	c.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	var tween := c.create_tween()
	tween.tween_property(c,"modulate:a",0.0,0.25)
	tween.tween_callback(c.queue_free)

func _process(_delta: float) -> void:
	if held_key!="" and Time.get_ticks_msec()>=repeat_at:
		_enter(held_key,{})
		repeat_at=Time.get_ticks_msec()+180

func _unhandled_input(e: InputEvent) -> void:
	if e is InputEventKey:
		var code: int = e.physical_keycode if e.physical_keycode!=0 else e.keycode
		var action: String = KEY_ACTION.get(code,"")
		if action.is_empty() or e.echo:
			return
		if e.pressed:
			_enter(action,{})
			if action in MOVE:
				held_key=action
				held_code=code
				repeat_at=Time.get_ticks_msec()+285
		elif code==held_code:
			held_key=""
		get_viewport().set_input_as_handled()
		return
	if not playing or hud.mode!="":
		return
	if e is InputEventScreenTouch:
		if e.pressed and touch_id<0:
			touch_id=e.index
			touch_at=Time.get_ticks_msec()
			drag_start=e.position
		elif e.index==touch_id:
			touch_id=-1
			if not e.canceled:
				_gesture(e.position)
	elif e is InputEventMouseButton and e.button_index==MOUSE_BUTTON_LEFT and e.device!=InputEvent.DEVICE_ID_EMULATION:
		if e.pressed:
			drag_start=e.position
			touch_at=Time.get_ticks_msec()
			swiping_mouse=true
		elif swiping_mouse:
			swiping_mouse=false
			_gesture(e.position)

func _gesture(stop: Vector2) -> void:
	if Time.get_ticks_msec()-touch_at>750:
		return
	var diff := stop - drag_start
	if diff.length()<28:
		var hit: String = view.pick(stop)
		_enter("interact",{} if hit.is_empty() else {"id":hit})
	elif absf(diff.x)>absf(diff.y):
		_enter("turn_right" if diff.x>0 else "turn_left",{})
	else:
		_enter("forward" if diff.y<0 else "back",{})

func _smoke() -> void:
	_start("godot-smoke",false,[],"")
	if run.map.is_empty() or run.heroes.size()!=4 or not view.geometry_built:
		get_tree().quit(17)
		return
	var old_time: float = run.time
	_enter("turn_right",{})
	_enter("wait",{})
	if run.time <= old_time:
		get_tree().quit(18)
		return
	_enter("map",{})
	_enter("escape",{})
	_enter("bag",{})
	_enter("escape",{})
	_start("godot-smoke",true,[],"caves")
	if run.map.size()<20:
		get_tree().quit(19)
		return
	audio.stop()
	await get_tree().create_timer(0.10).timeout
	print("SMOKE_OK campaign, turn, wait, map, inventory, procedural caves")
	get_tree().quit()
