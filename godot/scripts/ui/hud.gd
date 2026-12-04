extends CanvasLayer

signal intent(action: String, data: Dictionary)
signal start_requested(seed_text: String, procedural: bool, party_ids: Array, style: String)
signal sound_requested
const C_BG := Color("#12131ef4")
const C_EDGE := Color("#776046")
const C_LIGHT := Color("#efdab1")
const C_MUTED := Color("#b5a8aa")
const C_HI := Color("#dca468")
const EQUIP := {"head":"Голова","neck":"Амулет","body":"Доспех","finger":"Кольцо","feet":"Сапоги"}
const ATTR := {"str":"Сила","dex":"Ловкость","vit":"Выносливость","wil":"Воля","armor":"Броня","evasion":"Уклонение","accuracy":"Точность","speed":"Скорость","meleeBonus":"Ближний бой","rangedBonus":"Дальний бой","spellBonus":"Магия"}
const FACE := ["С","В","Ю","З"]
const DEFAULT_PARTY := ["torvik","isolde","lioren","aldric"]
var base: Control
var side: VBoxContainer
var overlay: Control
var title_label: Label
var msg_label: Label
var floor_label: Label
var now_label: Label
var sound_button: Button
var controls: HBoxContainer
var run
var selected_slot: Dictionary = {}
var chosen_party: Array = DEFAULT_PARTY.duplicate()
var texture_cache: Dictionary = {}
var mode := ""
var hero_index := 0
var map_box: Control
var slot_widgets: Dictionary = {}
var hero_views: Array = []
var mailog: Array[String] = []
var seed_input: LineEdit
var drag_start := Vector2.ZERO
var touch_id := -1
var hand_hold := {}
var suppress_hand := false
var held_button := ""
var next_hold := 0

func _ready() -> void:
	base = Control.new()
	base.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(base)
	base.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)

func _style(bg: Color, edge: Color, size := 1) -> StyleBoxFlat:
	var s := StyleBoxFlat.new()
	s.bg_color = bg
	s.border_color = edge
	s.set_border_width_all(size)
	s.set_corner_radius_all(3)
	s.content_margin_left = 7.0
	s.content_margin_right = 7.0
	s.content_margin_top = 4.0
	s.content_margin_bottom = 4.0
	return s

func _panel(bg := C_BG) -> PanelContainer:
	var p := PanelContainer.new()
	p.add_theme_stylebox_override("panel",_style(bg,C_EDGE))
	return p

func _label(t: String, size := 14, color := C_LIGHT) -> Label:
	var l := Label.new()
	l.text = t
	l.mouse_filter = Control.MOUSE_FILTER_IGNORE
	l.add_theme_font_size_override("font_size",size)
	l.add_theme_color_override("font_color",color)
	return l

func _button(t: String, callback: Callable, size := 15) -> Button:
	var b := Button.new()
	b.text = t
	b.focus_mode = Control.FOCUS_NONE
	b.add_theme_font_size_override("font_size",size)
	b.add_theme_color_override("font_color",C_LIGHT)
	b.add_theme_color_override("font_hover_color",Color.WHITE)
	b.add_theme_color_override("font_pressed_color",Color.WHITE)
	b.add_theme_stylebox_override("normal",_style(Color("#282232"),C_EDGE))
	b.add_theme_stylebox_override("hover",_style(Color("#42354a"),C_HI))
	b.add_theme_stylebox_override("pressed",_style(Color("#5a3a39"),C_HI,2))
	b.pressed.connect(callback)
	return b

func _texture(group: String, key: String) -> Texture2D:
	var path := "res://assets/%s/%s.png" % [group,key]
	if not texture_cache.has(path):
		texture_cache[path] = load(path) if ResourceLoader.exists(path) else null
	return texture_cache[path]

func _clear_base() -> void:
	for child in base.get_children():
		child.queue_free()
	overlay = null
	held_button = ""
	mode = ""

func _modal() -> VBoxContainer:
	_dismiss()
	var shade := ColorRect.new()
	shade.color = Color("#070914b3")
	base.add_child(shade)
	shade.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	overlay = shade
	var center := CenterContainer.new()
	shade.add_child(center)
	center.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	var frame := _panel()
	center.add_child(frame)
	var col := VBoxContainer.new()
	col.add_theme_constant_override("separation",8)
	frame.add_child(col)
	return col

func _dismiss() -> void:
	if is_instance_valid(overlay):
		overlay.queue_free()
	overlay = null
	map_box = null
	mode = ""

func menu(state, initial_seed := "") -> void:
	run = state
	_clear_base()
	var col := _modal()
	mode = "menu"
	var photo := TextureRect.new()
	photo.texture = load("res://scenes/ui/camp_background.jpg")
	photo.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	photo.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_COVERED
	photo.modulate = Color("#ad8d9f")
	photo.mouse_filter = Control.MOUSE_FILTER_IGNORE
	base.add_child(photo)
	base.move_child(photo,0)
	photo.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	col.custom_minimum_size = Vector2(560,0)
	var label := _label("LEVERS  ADVENTURE",35)
	label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	col.add_child(label)
	var sub := _label("Четыре героя. Один спуск. Света на всех не хватит.",15,C_MUTED)
	sub.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	col.add_child(sub)
	col.add_child(HSeparator.new())
	var header := _label("ПАРТИЯ · 2 ВПЕРЕДИ / 2 СЗАДИ",13,C_HI)
	col.add_child(header)
	var roster := GridContainer.new()
	roster.columns = 4
	col.add_child(roster)
	var all: Dictionary = state.hero_defs
	for id in all:
		var character: Dictionary = all[id]
		var b := _button(str(character.get("name",id)),func():_toggle_party(id,roster),14)
		b.custom_minimum_size = Vector2(130,52)
		b.set_meta("hero_id",id)
		b.tooltip_text = str(character.get("title",""))
		var icon := _texture("portraits",str(character.get("portrait","")))
		if icon != null:
			b.icon = icon
			b.expand_icon = true
		roster.add_child(b)
	_refresh_party(roster)
	var row := HBoxContainer.new()
	col.add_child(row)
	seed_input = LineEdit.new()
	seed_input.placeholder_text = "Ключ генерации (необязательно)"
	seed_input.max_length = 56
	seed_input.text = initial_seed
	seed_input.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(seed_input)
	var style := OptionButton.new()
	for kind in ["По очереди","Залы","Пещеры","Катакомбы","Шахты","Бездна"]:
		style.add_item(kind)
	row.add_child(style)
	var begin := HBoxContainer.new()
	col.add_child(begin)
	var story := _button("Забытый склеп",func():_start(false,style.selected),18)
	var random := _button("Случайное подземелье",func():_start(true,style.selected),18)
	story.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	random.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	begin.add_child(story)
	begin.add_child(random)
	col.add_child(_label("WASD — шаг  ·  Q/E — поворот  ·  F — действие  ·  M — карта",13,C_MUTED))
	var lower := HBoxContainer.new()
	col.add_child(lower)
	var version := _label("Godot Edition  /  Воксельное подземелье от первого лица",12,C_MUTED)
	version.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	lower.add_child(version)
	lower.add_child(_button("Авторы",func():_credits(initial_seed),12))

func _credits(seed_hint: String) -> void:
	var col := _modal()
	mode = "credits"
	col.custom_minimum_size = Vector2(570,0)
	col.add_child(_label("АВТОРЫ И ИСТОЧНИКИ",23,C_HI))
	var scroll := ScrollContainer.new()
	scroll.custom_minimum_size = Vector2(550,360)
	col.add_child(scroll)
	var credits := _label(FileAccess.get_file_as_string("res://audio/CREDITS.txt"),13)
	credits.custom_minimum_size.x = 530
	credits.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	scroll.add_child(credits)
	col.add_child(_button("В лагерь",func():menu(run,seed_hint),14))

func _toggle_party(id: String, roster: GridContainer) -> void:
	if chosen_party.has(id):
		chosen_party.erase(id)
	elif chosen_party.size()<4:
		chosen_party.append(id)
	else:
		chosen_party.pop_back()
		chosen_party.append(id)
	_refresh_party(roster)

func _refresh_party(roster: GridContainer) -> void:
	for b in roster.get_children():
		var id: String = b.get_meta("hero_id")
		var n := chosen_party.find(id)
		var d: Dictionary = run.hero_defs[id]
		b.text = ("%s. " % (n+1) if n>=0 else "") + str(d.get("name",id))
		b.modulate = Color.WHITE if n>=0 else Color("#bcafbd")

func _start(proc: bool, style_idx: int) -> void:
	if chosen_party.size() != 4:
		seed_input.placeholder_text = "Выбери ровно четырёх героев"
		seed_input.text = ""
		return
	var styles := ["","rooms","caves","catacombs","mine","mixed"]
	start_requested.emit(seed_input.text,proc,chosen_party.duplicate(),styles[style_idx])

func build(state) -> void:
	_clear_base()
	run = state
	selected_slot.clear()
	mailog.clear()
	hero_views.clear()
	var card := _panel()
	base.add_child(card)
	card.set_anchors_and_offsets_preset(Control.PRESET_RIGHT_WIDE)
	card.offset_left = -228
	card.offset_top = 6
	card.offset_right = -6
	card.offset_bottom = -6
	side = VBoxContainer.new()
	side.add_theme_constant_override("separation",5)
	card.add_child(side)
	title_label = _label("ОТРЯД",17,C_HI)
	side.add_child(title_label)
	for i in range(4):
		var h := _panel(Color("#201e2a"))
		side.add_child(h)
		var row := HBoxContainer.new()
		h.add_child(row)
		var portrait := _button("",func():_portrait(i),12)
		portrait.custom_minimum_size = Vector2(47,65)
		portrait.expand_icon = true
		row.add_child(portrait)
		var details := VBoxContainer.new()
		details.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(details)
		var name_lbl := _label("",14)
		details.add_child(name_lbl)
		var hp := _bar(Color("#b34b58"))
		var mp := _bar(Color("#4869ab"))
		details.add_child(hp)
		details.add_child(mp)
		var hands := HBoxContainer.new()
		details.add_child(hands)
		var weapons: Array[Button] = []
		for hand in range(2):
			var weapon := _button("",func():_hand(i,hand),12)
			weapon.expand_icon = true
			weapon.custom_minimum_size = Vector2(56,24)
			weapon.size_flags_horizontal = Control.SIZE_EXPAND_FILL
			weapon.gui_input.connect(func(e: InputEvent):_hand_mouse(e,i,hand))
			weapon.button_down.connect(func():hand_hold={"i":i,"j":hand,"at":Time.get_ticks_msec()})
			weapon.button_up.connect(func():hand_hold.clear())
			hands.add_child(weapon)
			weapons.append(weapon)
		hero_views.append({"portrait":portrait,"name":name_lbl,"hp":hp,"mp":mp,"hands":weapons})
	var tools := HBoxContainer.new()
	for a in [{"text":"Сумка","func":_bag},{"text":"Карта","func":toggle_map},{"text":"Меню","func":func():intent.emit("menu",{})}]:
		var b := _button(a.text,a.func,13)
		b.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		tools.add_child(b)
	side.add_child(tools)
	var top := _panel(Color("#141321e0"))
	base.add_child(top)
	top.position = Vector2(10,9)
	var top_row := HBoxContainer.new()
	top.add_child(top_row)
	floor_label = _label("",16)
	now_label = _label("",13,C_MUTED)
	sound_button = _button("Звук",func():sound_requested.emit(),12)
	top_row.add_child(floor_label)
	top_row.add_child(now_label)
	top_row.add_child(sound_button)
	controls = HBoxContainer.new()
	base.add_child(controls)
	controls.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_LEFT)
	controls.position = Vector2(12, base.size.y - 115)
	controls.add_theme_constant_override("separation",8)
	var move := GridContainer.new()
	move.columns = 3
	move.add_theme_constant_override("h_separation",4)
	move.add_theme_constant_override("v_separation",4)
	controls.add_child(move)
	for def in [["↶","turn_left"],["↑","forward"],["↷","turn_right"],["←","left"],["↓","back"],["→","right"]]:
		var a: String = def[1]
		var b := _button(def[0],func():pass,23)
		b.custom_minimum_size = Vector2(56,46)
		b.button_down.connect(func():_move_held(a))
		b.button_up.connect(func():held_button="")
		move.add_child(b)
	var misc := VBoxContainer.new()
	controls.add_child(misc)
	for def in [["Действие","interact"],["Ждать","wait"]]:
		var a: String = def[1]
		var b := _button(def[0],func():intent.emit(a,{}),15)
		b.custom_minimum_size = Vector2(102,46)
		misc.add_child(b)
	msg_label = _label("",15,C_LIGHT)
	msg_label.add_theme_color_override("font_shadow_color",Color.BLACK)
	msg_label.add_theme_constant_override("shadow_offset_x",2)
	msg_label.add_theme_constant_override("shadow_offset_y",2)
	base.add_child(msg_label)
	msg_label.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_LEFT)
	msg_label.offset_bottom = -117
	msg_label.offset_top = -170
	msg_label.offset_left = 14
	msg_label.offset_right = 700
	refresh()

func _move_held(action: String) -> void:
	held_button = action
	next_hold = Time.get_ticks_msec() + 285
	intent.emit(action,{})

func _process(_delta: float) -> void:
	if not hand_hold.is_empty() and Time.get_ticks_msec()-int(hand_hold.at)>520:
		var i := int(hand_hold.i)
		var j := int(hand_hold.j)
		hand_hold.clear()
		suppress_hand = true
		_character(i)
		_pick_slot({"kind":"hand","hero":i,"hand":j})
		await get_tree().create_timer(0.7).timeout
		suppress_hand = false
	if held_button != "" and Time.get_ticks_msec() >= next_hold:
		intent.emit(held_button,{})
		next_hold = Time.get_ticks_msec() + 180

func _bar(c: Color) -> ProgressBar:
	var bar := ProgressBar.new()
	bar.show_percentage = false
	bar.custom_minimum_size = Vector2(68,6)
	bar.mouse_filter = Control.MOUSE_FILTER_IGNORE
	bar.add_theme_stylebox_override("background",_style(Color("#282630"),Color("#41394b"),0))
	bar.add_theme_stylebox_override("fill",_style(c,c,0))
	return bar

func _item_id(it: Variant) -> String:
	if it == null:
		return ""
	if it is Dictionary:
		return str(it.get("id",it.get("item","")))
	return str(it)

func _item(it: Variant) -> Dictionary:
	return run.items.get(_item_id(it),{})

func _name(it: Variant) -> String:
	var key := _item_id(it)
	return "—" if key.is_empty() else str(_item(it).get("name",key))

func _slot_key(r: Dictionary) -> String:
	return "%s/%s/%s" % [r.get("kind"),r.get("hero",r.get("index",-1)),r.get("slot",r.get("hand",""))]

func refresh() -> void:
	if not is_instance_valid(side):
		return
	floor_label.text = "%02d · %s  [%s]" % [run.depth,run.level_name,FACE[run.facing]]
	now_label.text = "  Время %.1f " % run.time
	for i in range(mini(4,run.heroes.size())):
		var h: Dictionary = run.heroes[i]
		var def: Dictionary = h.get("def",h)
		var s: Dictionary = run.hero_stats(i)
		var a: Dictionary = hero_views[i]
		a.name.text = "%s · %s ур." % [def.get("name",""),h.get("level",1)]
		a.portrait.icon = _texture("portraits",str(def.get("portrait","")))
		if a.portrait.icon == null:
			a.portrait.text = str(def.get("name","?")).left(1)
		a.hp.max_value = maxf(1,s.get("maxHp",1))
		a.hp.value = h.get("hp",0)
		a.mp.max_value = maxf(1,s.get("maxMp",1))
		a.mp.value = h.get("mp",0)
		a.portrait.tooltip_text = "%s HP / %s · %s MP / %s" % [h.get("hp",0),s.get("maxHp",0),h.get("mp",0),s.get("maxMp",0)]
		a.portrait.modulate = Color.WHITE if h.get("hp",0)>0 else Color("#796b72")
		var hand_ids: Array = h.get("hands",[null,null])
		var ready: Array = h.get("ready",[0.0,0.0])
		for j in range(2):
			var hand: Button = a.hands[j]
			var it = hand_ids[j]
			var key := _item_id(it)
			hand.icon = null if key.is_empty() else _texture("items",str(_item(it).get("icon",key)))
			hand.text = (_name(it) if hand.icon == null else "") if float(ready[j]) <= run.time else "%.1f" % (float(ready[j])-run.time)
			hand.tooltip_text = _name(it) + " · правый клик: снаряжение"
			hand.modulate = Color.WHITE if float(ready[j]) <= run.time else Color("#ae8e93")
	if is_instance_valid(map_box):
		map_box.queue_redraw()

func note(messages: Array) -> void:
	for m in messages:
		if not str(m).is_empty():
			mailog.append(str(m))
	while mailog.size()>3:
		mailog.pop_front()
	if is_instance_valid(msg_label):
		msg_label.text = "\n".join(mailog)

func sound_label(t: String) -> void:
	if is_instance_valid(sound_button):
		sound_button.text = t

func _hand(i: int,j: int) -> void:
	if suppress_hand:
		return
	if not selected_slot.is_empty():
		_pick_slot({"kind":"hand","hero":i,"hand":j})
	else:
		intent.emit("attack",{"hero":i,"hand":j})

func _hand_mouse(e: InputEvent,i: int,j: int) -> void:
	if e is InputEventMouseButton and e.button_index == MOUSE_BUTTON_RIGHT and e.pressed:
		hero_index = i
		_character(i)
		_pick_slot({"kind":"hand","hero":i,"hand":j})

func _portrait(i: int) -> void:
	if not selected_slot.is_empty():
		var it: Dictionary = _item(run.get_slot(selected_slot))
		if it.get("kind","") == "potion" or _item_id(run.get_slot(selected_slot)).begins_with("potion"):
			intent.emit("drink",{"from":selected_slot.duplicate(),"hero":i})
			selected_slot.clear()
			return
	_character(i)

func _slot(parent: Container, ref: Dictionary, label_text := "", compact := false) -> void:
	var it = run.get_slot(ref)
	var b := _button(label_text if label_text!="" else _name(it),func():_pick_slot(ref),12)
	var key := _item_id(it)
	b.custom_minimum_size = Vector2(62,34) if compact else Vector2(105,34)
	if not key.is_empty():
		b.icon = _texture("items",str(_item(it).get("icon",key)))
		b.expand_icon = true
		b.tooltip_text = _name(it)
		if compact and b.icon != null:
			b.text = ""
		elif compact:
			b.text = _name(it).left(9)
	if ref==selected_slot:
		b.modulate = Color("#ffd688")
	parent.add_child(b)

func _pick_slot(r: Dictionary) -> void:
	var value = run.get_slot(r)
	if selected_slot.is_empty():
		if value != null:
			selected_slot = r
	elif selected_slot==r:
		selected_slot.clear()
	else:
		intent.emit("swap",{"from":selected_slot.duplicate(),"to":r})
		selected_slot.clear()
	if mode=="bag":
		_bag()
	elif mode=="hero":
		_character(hero_index)

func _description() -> String:
	if selected_slot.is_empty():
		return "Выбери вещь, затем место для неё."
	var key := _item_id(run.get_slot(selected_slot))
	var it: Dictionary = _item(key)
	var details := "%s%s" % [_name(key)," · проклятие" if it.get("cursed",false) else ""]
	var rarity: String = str(it.get("rarity",""))
	if not rarity.is_empty():
		details += "  ·  " + rarity
	var damage: Array = it.get("damage",[])
	if damage.size()==2:
		details += "  ·  урон %s–%s" % [damage[0],damage[1]]
	var spec: Dictionary = it.get("attack",{})
	if spec.has("cooldown"):
		details += "  ·  перезарядка %.1f" % float(spec.cooldown)
	var benefits: Dictionary = it.get("bonus",{}).duplicate()
	if it.has("armor"):
		benefits["armor"] = it.armor
	if not benefits.is_empty():
		var tags: Array[String] = []
		for tag in benefits:
			tags.append("%s %+d" % [ATTR.get(tag,tag),int(benefits[tag])])
		details += "  ·  " + ", ".join(tags)
	if mode=="hero" and selected_slot.get("kind")=="bag":
		var h: Dictionary = run.heroes[hero_index]
		var slot: String = it.get("slot","")
		var equipped = h.hands[0] if slot=="hand" else h.equip.get(slot)
		var previous := _item(equipped)
		if equipped!=null:
			details += "\nНадето: "+_name(equipped)
			var difference := int(it.get("armor",0))-int(previous.get("armor",0))
			if difference!=0:
				details += " · разница брони %+d" % difference
			var prev_damage: Array = previous.get("damage",[])
			if prev_damage.size()==2 and damage.size()==2:
				details += " · разница урона %+d/%+d" % [int(damage[0])-int(prev_damage[0]),int(damage[1])-int(prev_damage[1])]
	if it.has("description"):
		details += "\n"+str(it.description)
	return details

func _bag() -> void:
	var col := _modal()
	mode = "bag"
	_bar_heading(col,"СУМКА ОТРЯДА")
	_bag_slots(col)
	_equipment_shortcuts(col)
	var help := _label(_description(),13,C_MUTED)
	help.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	col.add_child(help)

func _bar_heading(col: VBoxContainer,text: String) -> void:
	var row := HBoxContainer.new()
	col.add_child(row)
	var title := _label(text,22,C_HI)
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(title)
	row.add_child(_button("Закрыть",_dismiss,13))

func _bag_slots(col: VBoxContainer) -> void:
	var grid := GridContainer.new()
	grid.columns = 8
	col.add_child(grid)
	for p in range(run.bag.size()):
		_slot(grid,{"kind":"bag","index":p},"",true)

func _equipment_shortcuts(col: VBoxContainer) -> void:
	var strip := HBoxContainer.new()
	col.add_child(strip)
	for i in range(run.heroes.size()):
		var h: Dictionary = run.heroes[i]
		var d: Dictionary = h.get("def",h)
		var id := i
		var b := _button(str(d.get("name",i)),func():_portrait(id),13)
		b.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		strip.add_child(b)

func _character(i: int) -> void:
	hero_index = i
	var col := _modal()
	mode = "hero"
	var h: Dictionary = run.heroes[i]
	var d: Dictionary = h.get("def",h)
	_bar_heading(col,str(d.get("name","Герой")))
	col.add_child(_label("%s · уровень %d · опыт %d" % [d.get("title",""),h.get("level",1),h.get("xp",0)],15,C_MUTED))
	var grid := GridContainer.new()
	grid.columns = 4
	col.add_child(grid)
	var stats: Dictionary = run.hero_stats(i)
	for k in ATTR:
		if stats.has(k):
			grid.add_child(_label("%s: %s" % [ATTR[k],stats[k]],13))
	var gear := GridContainer.new()
	gear.columns = 4
	col.add_child(gear)
	for slot in EQUIP:
		_slot(gear,{"kind":"equip","hero":i,"slot":slot},EQUIP[slot]+": "+_name(run.get_slot({"kind":"equip","hero":i,"slot":slot})))
	for hand in range(2):
		_slot(gear,{"kind":"hand","hero":i,"hand":hand},"Рука "+str(hand+1)+": "+_name(h.hands[hand]))
	_bag_slots(col)
	_equipment_shortcuts(col)
	var help := _label(_description(),13,C_MUTED)
	help.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	col.add_child(help)

func toggle_map() -> void:
	if mode=="map":
		_dismiss()
		return
	var col := _modal()
	mode = "map"
	_bar_heading(col,"КАРТА · "+str(run.level_name))
	map_box = Control.new()
	map_box.custom_minimum_size = Vector2(525,390)
	col.add_child(map_box)
	map_box.draw.connect(_draw_map)
	col.add_child(_label("Золото — партия  ·  Янтарь — сундук  ·  Фиолетовый — спуск",13,C_MUTED))

func _draw_map() -> void:
	if not is_instance_valid(map_box) or run.map.is_empty():
		return
	var step := minf(16.0,minf(map_box.size.x/maxi(1,run.map[0].length()),map_box.size.y/maxi(1,run.map.size())))
	var base_pos := (map_box.size - Vector2(run.map[0].length(),run.map.size())*step)*0.5
	for p in run.seen:
		if p is not Vector2i or p.y<0 or p.y>=run.map.size() or p.x<0 or p.x>=run.map[p.y].length():
			continue
		var c: String = run.map[p.y][p.x]
		var color := Color("#82766d") if c in [".","_",",",":","b","~"] else Color("#423747")
		map_box.draw_rect(Rect2(base_pos+Vector2(p)*step,Vector2.ONE*(step-0.7)),color)
	for o in run.objects.values():
		var p := Vector2i(o.x,o.y)
		if not run.seen.has(p):
			continue
		var col: Color = {"door":Color("#b28a68"),"chest":Color("#dca253"),"stairs":Color("#b49aee"),"item":Color("#8cc3bb")}.get(o.get("type",""),Color.TRANSPARENT)
		if col.a>0:
			map_box.draw_circle(base_pos+(Vector2(p)+Vector2(0.5,0.5))*step,step*0.24,col)
	var p := base_pos+(Vector2(run.pos)+Vector2(0.5,0.5))*step
	var d: Vector2 = [Vector2.UP,Vector2.RIGHT,Vector2.DOWN,Vector2.LEFT][run.facing]
	map_box.draw_circle(p,step*0.36,Color("#ffe093"))
	map_box.draw_line(p,p+d*step*0.70,Color.WHITE,1.3,true)

func game_over() -> void:
	var col := _modal()
	mode = "over"
	col.add_child(_label("ПОДЗЕМЕЛЬЕ ЗАБРАЛО ОТРЯД",23,C_HI))
	col.add_child(_label("Достигнут этаж %s." % run.depth,16,C_MUTED))
	col.add_child(_button("В лагерь",func():intent.emit("menu",{}),17))
