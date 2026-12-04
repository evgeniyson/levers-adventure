extends RefCounted

const PartyRules := preload("res://scripts/core/party_rules.gd")
const Generator := preload("res://scripts/core/dungeon_gen.gd")
const DIRS := [Vector2i.UP, Vector2i.RIGHT, Vector2i.DOWN, Vector2i.LEFT]
const DEFAULT_PARTY := ["torvik","isolde","lioren","aldric"]
const FLOOR_TILES := "._b,:~"
const SECRET_TILES := "SZQWVY"
const ACTION_TIME := {"step":1.0,"turn":0.5,"bump":0.3,"interact":0.6,"attack":0.4,"drink":0.5,"wait":1.0}
const MOVES := {"forward":0,"back":2,"left":3,"right":1,"strafeLeft":3,"strafeRight":1}

var map: Array[String] = []
var pos := Vector2i.ZERO
var facing := 0
var objects: Dictionary = {}
var torches: Array = []
var heroes: Array = []
var bag: Array = []
var items: Dictionary = {}
var hero_defs: Dictionary = {}
var monster_defs: Dictionary = {}
var seen: Dictionary = {}
var level_name := ""
var level_kind := ""
var depth := 1
var time := 0.0
var turn := 0
var dead := false
var run_seed := ""
var _style := ""
var _drops := 0
var _rng := RandomNumberGenerator.new()
var _monsters: Array[Dictionary] = []
var _cells: Dictionary = {}
var _monster_cells: Dictionary = {}

func _table(file: String) -> Dictionary:
	return JSON.parse_string(FileAccess.get_file_as_string("res://data/" + file + ".json"))

func start_game(seed: String = "", procedural: bool = false, start_depth: int = 1, party_ids: Array = [], style: String = "") -> void:
	run_seed = seed if not seed.is_empty() else str(Time.get_ticks_usec())
	_style = style
	depth = maxi(1,start_depth)
	turn = 0
	dead = false
	items = _table("items")
	hero_defs = _table("heroes")
	monster_defs = _table("monsters")
	heroes.clear()
	var picked: Array = []
	for id in party_ids:
		if hero_defs.has(id) and not picked.has(id) and picked.size() < 4:
			picked.append(id)
	for id in DEFAULT_PARTY:
		if not picked.has(id) and picked.size() < 4:
			picked.append(id)
	for id in picked:
		var d: Dictionary = hero_defs[id]
		var h: Dictionary = d.duplicate(true)
		h.merge({"def":d,"level":1,"xp":0,"hp":1,"mp":0,"equip":{"head":null,"neck":null,"body":null,"finger":null,"feet":null},"ready":[0.0,0.0],"cooldown":[1.0,1.0]})
		heroes.append(h)
		var s := hero_stats(heroes.size()-1)
		h.hp = s.maxHp
		h.mp = s.maxMp
	bag.resize(32)
	bag.fill(null)
	bag[0] = "potion_health"
	if not procedural and depth == 1:
		_load_level(_table("level1"))
	else:
		_generate_level()

func _generate_level() -> void:
	var generator := Generator.new()
	_load_level(generator.build(run_seed,depth,_style,items))

func advance_floor() -> void:
	depth += 1
	_generate_level()

func _load_level(data: Dictionary) -> void:
	map.assign(data.map)
	pos = Vector2i(int(data.start.x),int(data.start.y))
	facing = int(data.start.dir)
	level_name = data.name
	level_kind = data.get("kind","story")
	torches = data.torches.duplicate(true)
	objects.clear()
	_cells.clear()
	_monsters.clear()
	_monster_cells.clear()
	seen.clear()
	time = 0.0
	_drops = 0
	_rng.seed = (run_seed + ":combat:" + str(depth)).hash()
	for h in heroes:
		h.ready = [0.0,0.0]
	for raw in data.objects:
		var o: Dictionary = raw.duplicate(true)
		o.x = int(o.x)
		o.y = int(o.y)
		var p := where(o)
		match o.type:
			"lever", "button":
				o.side = int(o.side)
				o.merge({"uses":0,"on":false})
			"door":
				o.open = bool(o.get("open",false))
				o.locked = o.has("lock")
				o.axis = "z" if not base_open(p+Vector2i.UP) and not base_open(p+Vector2i.DOWN) and base_open(p+Vector2i.RIGHT) and base_open(p+Vector2i.LEFT) else "x"
			"secret":
				o.open = bool(o.get("open",false))
			"chest":
				o.open = false
				o.locked = o.has("lock")
			"plate":
				o.merge({"used":false,"pressed":false})
			"trap":
				o.fired = 0
			"stairs":
				o.dir = 0
				for d in range(4):
					if base_open(p + DIRS[d]):
						o.dir = d
						break
			"monster":
				var d: Dictionary = monster_defs[o.kind]
				var lv := maxi(1,int(o.get("level",1)))
				var delta := lv-1
				var health := roundi(float(d.hp)*(1.0+0.28*delta))
				o.merge({"def":d,"level":lv,"name":d.name,"maxHp":health,"hp":health,"dead":false,"hunting":false,
					"armor":int(d.armor)+floori(delta/3.0),"xp":roundi(float(d.xp)*(1.0+0.35*delta)),
					"damage":[roundi(float(d.damage[0])*(1.0+0.15*delta)),roundi(float(d.damage[1])*(1.0+0.18*delta))],
					"facing":int(o.get("facing",2)),"readyAt":float(d.moveTime)*(0.3+0.7*_rng.randf()),
					"drops":o.get("drops",[]),"attacks":0,"hurts":0,"moves":0},true)
				_monsters.append(o)
				_monster_cells[p] = o
		objects[o.id] = o
		if o.type != "monster":
			_add_cell(o)
	_reveal()

func _add_cell(o: Dictionary) -> void:
	var p := where(o)
	if not _cells.has(p): _cells[p] = []
	_cells[p].append(o)

func _erase(o: Dictionary) -> void:
	objects.erase(o.id)
	var p := where(o)
	if _cells.has(p):
		_cells[p].erase(o)
		if _cells[p].is_empty(): _cells.erase(p)

func where(o: Dictionary) -> Vector2i:
	return Vector2i(int(o.x),int(o.y))

func tile_at(x: int, y: int) -> String:
	if y < 0 or y >= map.size() or x < 0 or x >= map[y].length():
		return "#"
	return map[y][x]

func base_open(p: Vector2i) -> bool:
	var t := tile_at(p.x,p.y)
	return t in FLOOR_TILES or t in SECRET_TILES

func is_walkable(x: int, y: int) -> bool:
	var p := Vector2i(x,y)
	if not base_open(p) or _monster_cells.has(p):
		return false
	for o in _cells.get(p,[]):
		if o.type == "chest" or (o.type in ["secret","door"] and not o.open):
			return false
	return true

func is_solid(x: int, y: int) -> bool:
	var p := Vector2i(x,y)
	if not base_open(p):
		return true
	for o in _cells.get(p,[]):
		if o.type == "secret" and not o.open:
			return true
	return false

func _sight_open(p: Vector2i) -> bool:
	if not base_open(p): return false
	for o in _cells.get(p,[]):
		if (o.type == "secret" or (o.type == "door" and o.kind == "wood")) and not o.open:
			return false
	return true

func _line_open(a: Vector2i, b: Vector2i) -> bool:
	var p := a
	var dx := absi(b.x-a.x)
	var dy := -absi(b.y-a.y)
	var sx := 1 if a.x < b.x else -1
	var sy := 1 if a.y < b.y else -1
	var err := dx+dy
	while p != b:
		var e := 2*err
		if e >= dy:
			err += dy
			p.x += sx
		if e <= dx:
			err += dx
			p.y += sy
		if p != b and not _sight_open(p):
			return false
	return true

func _reveal() -> void:
	for y in range(maxi(0,pos.y-5),mini(map.size(),pos.y+6)):
		for x in range(maxi(0,pos.x-5),mini(map[y].length(),pos.x+6)):
			var at := Vector2i(x,y)
			if _distance(at,pos) > 7 or not _line_open(pos,at):
				continue
			seen[at] = true
			if _sight_open(at):
				for dir in DIRS:
					var v: Vector2i = at+dir
					if v.y >= 0 and v.y < map.size() and v.x >= 0 and v.x < map[v.y].length():
						seen[v] = true

func _distance(a: Vector2i,b: Vector2i) -> int:
	return absi(a.x-b.x)+absi(a.y-b.y)

func message(t: String) -> Dictionary:
	return {"type":"message","text":t}

func sound(id: String, p: Vector2i) -> Dictionary:
	return {"type":"sound","id":id,"x":p.x,"y":p.y}

func get_slot(ref: Dictionary) -> Variant:
	return PartyRules.get_slot(self,ref)

func hero_stats(hero_index: int) -> Dictionary:
	return PartyRules.stats(self,hero_index)

func weapon_stats(hero_index: int,hand: int) -> Dictionary:
	return PartyRules.weapon(self,hero_index,hand)

func act(action: String,args: Dictionary = {}) -> Array:
	if dead or map.is_empty():
		return []
	var events: Array = []
	var cost := 0.0
	if action in ["turn_left","turn_right","turnLeft","turnRight"]:
		facing = posmod(facing + (-1 if action in ["turn_left","turnLeft"] else 1),4)
		events.append(sound("turn",pos))
		cost = ACTION_TIME.turn
	elif MOVES.has(action):
		var next: Vector2i = pos+DIRS[posmod(facing+int(MOVES[action]),4)]
		if is_walkable(next.x,next.y):
			var prev := pos
			pos = next
			events.append(sound("step_dirt" if tile_at(pos.x,pos.y) in [",",":","Q","W"] else "step_stone",pos))
			events.append_array(_enter(prev))
			cost = ACTION_TIME.step
		else:
			events.append(sound("bump",pos))
			cost = ACTION_TIME.bump
	else:
		match action:
			"wait": cost = ACTION_TIME.wait
			"interact":
				var id := str(args.get("id",""))
				if id.is_empty(): id = front_target()
				if not id.is_empty():
					events.append_array(_interact(id))
					cost = ACTION_TIME.interact
			"attack":
				var r := _attack(int(args.get("hero",-1)),int(args.get("hand",0)))
				events.append_array(r.events)
				if r.ok: cost = ACTION_TIME.attack
			"drink":
				var r: Dictionary = PartyRules.drink(self,args.get("from",{}),int(args.get("hero",0)))
				events.append_array(r.events)
				if r.ok: cost = ACTION_TIME.drink
			"swap":
				events.append_array(PartyRules.swap(self,args.get("from",{}),args.get("to",{})))
	if cost > 0.0:
		turn += 1
		if not _party_dead(): events.append_array(_advance(cost))
		if _party_dead():
			dead = true
			events.append({"type":"gameOver"})
		elif events.any(func(e): return e.type == "stairs"):
			advance_floor()
			events.append({"type":"floorChanged","depth":depth})
		_reveal()
	return events

func _party_dead() -> bool:
	for h in heroes:
		if h.hp > 0: return false
	return true

func front_target() -> String:
	var front: Vector2i = pos + DIRS[facing]
	for o in _cells.get(pos,[]):
		if o.type in ["lever","button"] and o.side == facing: return o.id
	for k in ["door","chest","item"]:
		for o in _cells.get(front,[]):
			if o.type == k: return o.id
	for o in _cells.get(pos,[]):
		if o.type == "item": return o.id
	return ""

func _interact(id: String) -> Array:
	var o: Dictionary = objects.get(id,{})
	if o.is_empty(): return []
	var p := where(o)
	var front: Vector2i = pos + DIRS[facing]
	match o.type:
		"lever", "button":
			if p != pos: return [message("Слишком далеко.")]
			o.uses += 1
			if o.type == "lever": o.on = not o.on
			return [sound(o.type,p)] + _toggle(o.targets)
		"door", "chest":
			if p != front: return [message("Слишком далеко.")]
			if o.type == "door" and o.kind == "gate":
				return [message("Решётка поднята.")] if o.open else [sound("locked",p),message("Решётку поднимает какой-то механизм.")]
			var ev := []
			var unlocking := false
			if o.locked:
				if not PartyRules.consume(self,o.lock):
					return [sound("locked",p),message("Сундук заперт. Нужен ключ." if o.type == "chest" else "Заперто. Нужен ключ.")]
				o.locked = false
				unlocking = true
				ev.append(sound("unlock",p))
			if o.type == "door":
				ev.append_array(_toggle([id],true if unlocking else not o.open))
				if unlocking: ev.append(message("%s повернулся в замке." % items[o.lock].name))
				return ev
			var first: bool = not o.open
			o.open = true
			if first: ev.append(sound("chest",p))
			if o.loot.is_empty():
				if first: ev.append(message("Сундук пуст."))
				return ev
			var taken: Array[String] = []
			while not o.loot.is_empty() and PartyRules.add(self,o.loot[0]):
				taken.append(o.loot.pop_front())
			if not taken.is_empty():
				ev.append(sound(items[taken[0]].sound,p))
				var names: Array[String] = []
				for it in taken: names.append(items[it].name)
				ev.append(message("Найдено: " + ", ".join(names)))
			if not o.loot.is_empty(): ev.append(message("Сумка полна — часть добычи осталась в сундуке."))
			return ev
		"item":
			if p != pos and p != front: return [message("Слишком далеко.")]
			if not PartyRules.add(self,o.item): return [message("Сумка полна.")]
			_erase(o)
			return [sound(items[o.item].sound,p),message("Подобрано: " + items[o.item].name)]
		"monster":
			if _distance(pos,p) <= 6 and _line_open(pos,p) and not o.dead:
				return [message("%s: %s/%s" % [o.name,o.hp,o.maxHp])]
	return []

func _toggle(targets: Array,want: Variant = null) -> Array:
	var events := []
	for id in targets:
		var o: Dictionary = objects.get(id,{})
		if o.is_empty() or o.type not in ["door","secret"]: continue
		var goal: bool = not o.open if want == null else want
		if goal == o.open: continue
		var p := where(o)
		if not goal and (p == pos or _monster_cells.has(p)):
			events.append(message("Что-то заклинило — механизм упёрся в " + ("героев." if p == pos else "чудовище.")))
			continue
		o.open = goal
		var far := _distance(p,pos) > 3
		if o.type == "secret":
			events.append(sound("secret",p))
			events.append({"type":"rumble"})
			events.append(message("Где-то с грохотом сдвинулась стена…" if far else "Стена с грохотом уходит в пол!"))
		else:
			o.locked = false
			events.append(sound("gate" if o.kind=="gate" else ("door_open" if goal else "door_close"),p))
			if far and o.kind == "gate":
				events.append(message("Где-то лязгнула решётка." if goal else "Где-то опустилась решётка."))
	return events

func _enter(prev: Vector2i) -> Array:
	var events := []
	for o in _cells.get(prev,[]):
		if o.type == "plate" and o.pressed:
			o.pressed = false
			if o.mode == "hold": events.append_array(_toggle(o.targets,false))
	for o in _cells.get(pos,[]):
		match o.type:
			"plate":
				o.pressed = true
				events.append(sound("plate",pos))
				if o.mode == "toggle": events.append_array(_toggle(o.targets))
				elif o.mode == "hold" or (o.mode == "once" and not o.used): events.append_array(_toggle(o.targets,true))
				o.used = true
			"trap":
				o.fired += 1
				events.append(sound("spikes",pos))
				events.append(message("Из пола выскочили шипы!"))
				for hero in range(heroes.size()):
					if heroes[hero].hp <= 0: continue
					var amount := _roll(o.damage)
					events.append_array(_damage(hero,amount if hero < 2 else maxi(1,roundi(amount*0.6))))
			"stairs":
				events.append({"type":"stairs"})
	return events

func _roll(d: Array) -> int:
	return _rng.randi_range(int(d[0]),int(d[1]))

func _damage(i: int, amount: int) -> Array:
	var h: Dictionary = heroes[i]
	var old := int(h.hp)
	h.hp = maxi(0,old-amount)
	if old == int(h.hp): return []
	var events := [{"type":"damage","hero":i,"amount":old-int(h.hp)}]
	events.append(sound(("death_" if h.hp == 0 else "hurt_") + str(h.voice),pos))
	return events

func _attack(i: int,hand: int) -> Dictionary:
	var failed := {"ok":false,"events":[]}
	if i < 0 or i >= heroes.size() or hand < 0 or hand > 1: return failed
	var h: Dictionary = heroes[i]
	if h.hp <= 0: return {"ok":false,"events":[message("%s без сознания." % h.name)]}
	if float(h.ready[hand]) > time + 0.000001: return {"ok":false,"events":[message("%s ещё не готов%s." % [h.name,"а" if h.voice == "f" else ""])]}
	var w := weapon_stats(i,hand)
	if w.is_empty(): return failed
	var target: Dictionary = {}
	if w.kind == "melee":
		if i >= 2: return {"ok":false,"events":[message("%s: из заднего ряда не дотянуться." % h.name)]}
		target = _monster_cells.get(pos+DIRS[facing],{})
		if target.is_empty(): return {"ok":false,"events":[message("Впереди никого нет.")]}
	else:
		if h.mp < w.mana: return {"ok":false,"events":[message("%s: не хватает маны." % h.name)]}
		for d in range(1,int(w.range)+1):
			var point: Vector2i = pos + DIRS[facing]*d
			target = _monster_cells.get(point,{})
			if not target.is_empty() or not _sight_open(point): break
		if target.is_empty(): return {"ok":false,"events":[message("Нет цели на линии выстрела.")]}
		h.mp -= w.mana
	h.ready[hand] = time + w.cooldown
	h.cooldown[hand] = w.cooldown
	target.hunting = true
	var events := [sound({"melee":"swing","ranged":"bow","spell":"spell"}[w.kind],pos)]
	var id: Variant = h.hands[hand]
	if id != null and items[id].get("bloodthirsty",false) and h.hp > 1:
		events.append_array(_damage(i,1))
	var accuracy := clampf(float({"melee":0.85,"ranged":0.8,"spell":0.92}[w.kind]) + float(hero_stats(i).accuracy)/100.0,0.05,0.98)
	if _rng.randf() > accuracy:
		events.append({"type":"monsterHit","id":target.id,"amount":0})
	else:
		if w.kind == "melee": events.append(sound("hit",where(target)))
		events.append_array(_hurt_monster(target,maxi(1,_roll([w.min,w.max])-int(target.armor))))
	return {"ok":true,"events":events}

func _hurt_monster(m: Dictionary,amount: int) -> Array:
	m.hp = maxi(0,int(m.hp)-amount)
	m.hurts += 1
	m.hunting = true
	var point := where(m)
	var events := [{"type":"monsterHit","id":m.id,"amount":amount}]
	if m.hp > 0:
		events.append(sound(m.def.voice.hurt,point))
		return events
	m.dead = true
	_monster_cells.erase(point)
	events.append(sound(m.def.voice.die,point))
	events.append(message("%s %s! +%s опыта" % [m.name,"повержена" if m.def.get("female",false) else "повержен",m.xp]))
	events.append_array(PartyRules.xp(self,int(m.xp)))
	for it in m.drops:
		var drop := {"id":"drop-%s" % _drops,"type":"item","x":point.x,"y":point.y,"item":it}
		_drops += 1
		objects[drop.id] = drop
		_add_cell(drop)
	return events

func _advance(dt: float) -> Array:
	var end := time+dt
	var events := []
	for _ix in range(maxi(500,_monsters.size()*6)):
		var next := {}
		for m in _monsters:
			if not m.dead and m.readyAt <= end and (next.is_empty() or m.readyAt < next.readyAt):
				next = m
		if next.is_empty(): break
		time = maxf(time,float(next.readyAt))
		events.append_array(_monster_act(next))
		if _party_dead(): break
	time = end
	return events

func _path_step(from: Vector2i, target: Vector2i) -> Vector2i:
	var queue: Array[Vector2i] = [from]
	var first: Dictionary = {from:from}
	var depths: Dictionary = {from:0}
	var top := 0
	while top < queue.size():
		var p := queue[top]
		top += 1
		if depths[p] >= 24: continue
		for dir in DIRS:
			var n: Vector2i = p+dir
			if n == target: return first[p]
			if first.has(n) or not is_walkable(n.x,n.y): continue
			first[n] = n if p == from else first[p]
			depths[n] = depths[p]+1
			queue.append(n)
	return from

func _monster_act(m: Dictionary) -> Array:
	var p := where(m)
	var dist := _distance(pos,p)
	var d: Dictionary = m.def
	if not m.hunting:
		m.readyAt += d.moveTime
		if dist <= int(d.sight) and _line_open(p,pos):
			m.hunting = true
			return [sound(d.voice.aggro,p)]
		return []
	if dist > 14:
		m.hunting = false
		m.readyAt += d.moveTime
		return []
	if dist == 1:
		m.facing = DIRS.find(pos-p)
		m.readyAt += d.attackTime
		m.attacks += 1
		var events := [sound(d.voice.attack,p)]
		var side := posmod(DIRS.find(p-pos)-facing,4)
		var exposed: Array = [[0,1],[1,3],[2,3],[0,2]][side]
		var alive: Array[int] = []
		var preferred: Array[int] = []
		for i in range(heroes.size()):
			if heroes[i].hp > 0:
				alive.append(i)
				if i in exposed: preferred.append(i)
		if alive.is_empty(): return events
		var pool: Array[int] = alive if preferred.is_empty() else preferred
		var hero: int = pool[_rng.randi_range(0,pool.size()-1)]
		var s := hero_stats(hero)
		if _rng.randf() > maxf(0.15,float(d.accuracy)-float(s.evasion)/100.0):
			events.append(sound("block",pos))
		else:
			events.append_array(_damage(hero,maxi(1,_roll(m.damage)-floori(s.armor/2.0))))
		return events
	m.readyAt += d.moveTime
	var step := _path_step(p,pos)
	if step == p: return []
	_monster_cells.erase(p)
	m.facing = DIRS.find(step-p)
	m.x = step.x
	m.y = step.y
	m.moves += 1
	_monster_cells[step] = m
	for t in _cells.get(step,[]):
		if t.type == "trap":
			t.fired += 1
			return [sound("spikes",step)] + _hurt_monster(m,_roll(t.damage)+2)
	return []
