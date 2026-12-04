extends RefCounted

const STYLES := ["rooms","caves","catacombs","mine","mixed"]
const NAMES := ["Залы","Пещеры","Катакомбы","Заброшенная шахта","Бездна"]
const SIZES := [Vector2i(64,48),Vector2i(60,56),Vector2i(59,51),Vector2i(64,48),Vector2i(96,72)]
const D4 := [Vector2i.UP,Vector2i.RIGHT,Vector2i.DOWN,Vector2i.LEFT]
# Brick, ossuary, moss, cave, mine, cursed.
const WALL := "#KMREX"
const ALT_WALL := "M##ERX"
const WALL_NEIGHBORS := [Vector2i.UP,Vector2i.RIGHT,Vector2i.DOWN,Vector2i.LEFT,Vector2i(1,1),Vector2i(-1,1),Vector2i(1,-1),Vector2i(-1,-1)]
const FLOOR := ".b.:,~"
const SECRET := "SZVQWY"
const MONSTERS := [["rat","cultist","skeleton"],["rat","skeleton","zombie"],["cultist","skeleton","spider"],["slime","spider","troll"],["rat","zombie","troll"],["cultist","skeleton","succubus"]]
const AFFIX := [["str","силы","any",1,2,0.4],["dex","ловкости","any",1,2,0.4],["vit","стойкости","any",1,2,0.4],["wil","воли","any",1,2,0.4],
	["hp","жизни","any",4,8,2],["mp","чар","any",3,6,1.5],["armor","защиты","armor",1,2,0.35],["evasion","ветра","any",2,4,0.8],
	["accuracy","меткости","weapon",3,6,1.2],["damage","остроты","weapon",1,2,0.45],["speed","быстроты","weapon",5,10,1.5]]
const CURSES := [["str",1,3],["dex",1,3],["vit",1,3],["wil",1,3],["hp",6,12],["evasion",3,6]]
var rng := RandomNumberGenerator.new()
var size := Vector2i.ZERO
var walk := PackedByteArray()
var themes := PackedByteArray()
var overrides: Dictionary = {}
var serial := 0
var objects: Array[Dictionary] = []
var torches: Array[Dictionary] = []
var taken: Dictionary = {}
var mounted: Dictionary = {}
var registry: Dictionary
var level_depth := 1

func build(seed: String, depth: int, style: String, items: Dictionary) -> Dictionary:
	level_depth = depth
	registry = items
	rng.seed = (seed + ":floor:" + str(depth)).hash()
	var typ := STYLES.find(style)
	if typ < 0: typ = posmod(depth-1,STYLES.size())
	var growth := minf(1.35,1.0+0.05*(depth-1))
	size = Vector2i(roundi(SIZES[typ].x*growth),roundi(SIZES[typ].y*growth))
	if typ == 2:
		size.x |= 1
		size.y |= 1
	walk.resize(size.x*size.y)
	themes.resize(size.x*size.y)
	if typ == 4:
		var mid := Vector2i(size.x/2+rng.randi_range(-4,4),size.y/2+rng.randi_range(-3,3))
		var kinds := _shuffle([0,1,2,3])
		var zones := [Rect2i(Vector2i.ZERO,mid),Rect2i(Vector2i(mid.x,0),Vector2i(size.x-mid.x,mid.y)),Rect2i(Vector2i(0,mid.y),Vector2i(mid.x,size.y-mid.y)),Rect2i(mid,size-mid)]
		for i in range(4): _shape(kinds[i],zones[i],i == 3)
	else:
		_shape(typ,Rect2i(Vector2i.ZERO,size),false)
	_connect()
	var first := _floors()
	if first.is_empty():
		_passage(Vector2i(2,2),size-Vector2i(3,3),0)
		first = _floors()
	var start := _flood(first[0]).far as Vector2i
	var routes := _flood(start)
	var end := routes.far as Vector2i
	var path: Array[Vector2i] = [end]
	while path[-1] != start:
		path.append(routes.prev[path[-1]])
	path.reverse()
	var protected: Dictionary = {}
	for p in path: protected[p] = true
	var dir := D4.find(path[1]-start) if path.size() > 1 else 0
	taken[start] = true
	_add("stairs","stairs",end)
	_populate(start,end,path,protected,first)
	var rows: Array[String] = []
	for y in range(size.y):
		var line := ""
		for x in range(size.x):
			var p := Vector2i(x,y)
			var j := _idx(p)
			var t: int = themes[j]
			if overrides.has(p):
				line += overrides[p]
			elif walk[j] == 1:
				if t in [0,1] and _variation(x>>2,y>>2,11)<0.2:
					line += "_" if t==0 else "."
				else: line += FLOOR[t]
			else:
				for d in WALL_NEIGHBORS:
					var neighbor: Vector2i = p+d
					if _open(neighbor):
						t = themes[_idx(neighbor)]
						break
				line += ALT_WALL[t] if _variation(x>>1,y>>1,7)<0.14 else WALL[t]
		rows.append(line)
	return {"name":"Этаж %s · %s" % [depth,NAMES[typ]],"kind":STYLES[typ],"map":rows,
		"start":{"x":start.x,"y":start.y,"dir":dir},"torches":torches,"objects":objects}

func _variation(x: int,y: int,salt: int) -> float:
	var v := ((x*73856093) ^ (y*19349663) ^ (salt*83492791)) & 0x7fffffff
	v = ((v^(v>>16)) * 0x45d9f3b) & 0x7fffffff
	return float(v % 1024)/1024.0

func _idx(p: Vector2i) -> int:
	return p.y*size.x+p.x

func _interior(p: Vector2i) -> bool:
	return p.x > 0 and p.y > 0 and p.x < size.x-1 and p.y < size.y-1

func _open(p: Vector2i) -> bool:
	return _interior(p) and walk[_idx(p)] == 1

func _carve(p: Vector2i,t: int) -> void:
	if not _interior(p): return
	walk[_idx(p)] = 1
	themes[_idx(p)] = t

func _paint_area(area: Rect2i,t: int) -> void:
	for y in range(area.position.y,area.end.y):
		for x in range(area.position.x,area.end.x):
			themes[_idx(Vector2i(x,y))] = t

func _room(area: Rect2i,t: int) -> void:
	for y in range(area.position.y,area.end.y):
		for x in range(area.position.x,area.end.x):
			_carve(Vector2i(x,y),t)

func _passage(a: Vector2i,b: Vector2i,t: int) -> void:
	var p := a
	var x_first := rng.randf() < 0.5
	while p != b:
		_carve(p,t)
		if p.x != b.x and (x_first or p.y == b.y):
			p.x += signi(b.x-p.x)
		else:
			p.y += signi(b.y-p.y)
	_carve(b,t)

func _shape(typ: int, a: Rect2i, cursed: bool) -> void:
	match typ:
		0: _rooms(a,[5,1,2] if cursed else [0,1,2])
		1: _caves(a,3)
		2: _maze(a,5 if cursed else 1)
		3: _mine(a,4)

func _shuffle(incoming: Array) -> Array:
	var a := incoming.duplicate()
	for i in range(a.size()-1,0,-1):
		var j := rng.randi_range(0,i)
		var temp: Variant = a[i]
		a[i] = a[j]
		a[j] = temp
	return a

func _split(a: Rect2i,depth: int,result: Array[Rect2i]) -> void:
	var x := a.size.x >= 18
	var y := a.size.y >= 16
	if depth >= 7 or (not x and not y) or (depth > 2 and rng.randf() < 0.12):
		result.append(a)
		return
	var horizontal := x and (not y or a.size.x > a.size.y*1.2 or (a.size.x >= a.size.y*0.8 and rng.randf()<0.5))
	var extent := a.size.x if horizontal else a.size.y
	var cut := rng.randi_range(floori(extent*0.38),ceili(extent*0.62))
	var b := Vector2i(cut,a.size.y) if horizontal else Vector2i(a.size.x,cut)
	var shift := Vector2i(cut,0) if horizontal else Vector2i(0,cut)
	_split(Rect2i(a.position,b),depth+1,result)
	_split(Rect2i(a.position+shift,a.size-shift),depth+1,result)

func _rooms(a: Rect2i,palette: Array) -> void:
	_paint_area(a,palette[0])
	var leaves: Array[Rect2i] = []
	_split(a,0,leaves)
	var centers: Array[Vector2i] = []
	for leaf in leaves:
		var w := rng.randi_range(3,maxi(3,mini(11,leaf.size.x-3)))
		var h := rng.randi_range(3,maxi(3,mini(9,leaf.size.y-3)))
		var p := leaf.position + Vector2i(rng.randi_range(1,maxi(1,leaf.size.x-w-1)),rng.randi_range(1,maxi(1,leaf.size.y-h-1)))
		var t: int = palette[rng.randi_range(0,palette.size()-1)]
		var room := Rect2i(p,Vector2i(w,h))
		_room(room,t)
		if w >= 7 and h >= 5 and rng.randf() < 0.5:
			for dy in range(1,h-1,2):
				for dx in range(1,w-1,3):
					var q := p+Vector2i(dx,dy)
					if rng.randf() < 0.8: walk[_idx(q)] = 0
		centers.append(room.get_center())
	for i in range(1,centers.size()): _passage(centers[i-1],centers[i],palette[0])
	for _k in range(ceili(centers.size()/4.0)):
		var p: Vector2i = centers[rng.randi_range(0,centers.size()-1)]
		var near := centers.duplicate()
		near.sort_custom(func(b,c): return p.distance_squared_to(b)<p.distance_squared_to(c))
		if near.size()>2: _passage(p,near[2],palette[0])

func _caves(a: Rect2i,t: int) -> void:
	_paint_area(a,t)
	var w := a.size.x
	var h := a.size.y
	var rock := PackedByteArray()
	rock.resize(w*h)
	for y in range(h):
		for x in range(w):
			rock[y*w+x] = 1 if x==0 or y==0 or x==w-1 or y==h-1 or rng.randf()<0.47 else 0
	for s in range(5):
		var next := PackedByteArray()
		next.resize(w*h)
		for y in range(h):
			for x in range(w):
				if x==0 or y==0 or x==w-1 or y==h-1:
					next[y*w+x] = 1
					continue
				var close := 0
				for dy in range(-1,2):
					for dx in range(-1,2): close += rock[(y+dy)*w+x+dx]
				if close >= 5:
					next[y*w+x] = 1
				elif s < 3 and close <= 2:
					var broad := 0
					for dy in range(-2,3):
						for dx in range(-2,3):
							var xx := x+dx
							var yy := y+dy
							broad += 1 if xx < 0 or yy < 0 or xx >= w or yy >= h else rock[yy*w+xx]
					if broad<=2: next[y*w+x] = 1
		rock = next
	for y in range(1,h-1):
		for x in range(1,w-1):
			if rock[y*w+x]==0: _carve(a.position+Vector2i(x,y),t)

func _maze(a: Rect2i,t: int) -> void:
	_paint_area(a,t)
	var domain := a.grow(-1)
	var pa := domain.position
	var prev: Dictionary = {pa:true}
	var stack: Array[Vector2i] = [pa]
	_carve(pa,t)
	while not stack.is_empty():
		var p := stack[-1]
		var advanced := false
		for d in _shuffle(D4):
			var n: Vector2i = p+d*2
			if not domain.has_point(n) or prev.has(n): continue
			prev[n] = true
			_carve(p+d,t)
			_carve(n,t)
			stack.append(n)
			advanced = true
			break
		if not advanced: stack.pop_back()
	for p in prev:
		if _neighbors(p).size() != 1 or rng.randf() > 0.7: continue
		for d in _shuffle(D4):
			if not _open(p+d) and domain.has_point(p+d*2) and _open(p+d*2):
				_carve(p+d,t)
				break
	for _i in range(floori(domain.get_area()/160.0)):
		var p: Vector2i = prev.keys()[rng.randi_range(0,prev.size()-1)]
		var room := Rect2i(p,Vector2i(3+rng.randi_range(0,1)*2,3+rng.randi_range(0,1)*2))
		if domain.encloses(room): _room(room,2 if rng.randf()<0.3 else t)

func _mine(a: Rect2i,t: int) -> void:
	_paint_area(a,t)
	var domain := a.grow(-1)
	var c := domain.get_center()
	var miners := [{"p":c,"d":Vector2i.RIGHT,"left":6},{"p":c,"d":Vector2i.LEFT,"left":6}]
	var dug := 0
	var goal := float(a.get_area())*0.24
	for i in range(20000):
		if dug >= goal: break
		var m: Dictionary = miners[i%miners.size()]
		if m.left <= 0:
			m.d = Vector2i(m.d.y,-m.d.x) if rng.randf()<0.5 else Vector2i(-m.d.y,m.d.x)
			m.left = rng.randi_range(4,11)
			if miners.size()<8 and rng.randf()<0.25: miners.append({"p":m.p,"d":-m.d,"left":rng.randi_range(4,9)})
			if rng.randf()<0.12:
				var room := Rect2i(m.p-Vector2i.ONE,Vector2i(rng.randi_range(3,5),rng.randi_range(3,4)))
				if domain.encloses(room):
					for y in range(room.position.y,room.end.y):
						for x in range(room.position.x,room.end.x):
							if not _open(Vector2i(x,y)): dug+=1
					_room(room,3 if rng.randf()<0.4 else t)
		var next: Vector2i = m.p + m.d
		if not domain.has_point(next):
			m.d = -m.d
			m.left = 0
			continue
		if not _open(next): dug+=1
		_carve(next,t)
		m.p = next
		m.left -= 1

func _floors() -> Array[Vector2i]:
	var a: Array[Vector2i] = []
	for y in range(1,size.y-1):
		for x in range(1,size.x-1):
			var p := Vector2i(x,y)
			if _open(p): a.append(p)
	return a

func _neighbors(p: Vector2i) -> Array[Vector2i]:
	var a: Array[Vector2i] = []
	for d in D4:
		if _open(p+d): a.append(p+d)
	return a

func _flood(start: Vector2i) -> Dictionary:
	var queue: Array[Vector2i] = [start]
	var prev: Dictionary = {start:start}
	var head := 0
	while head < queue.size():
		var p := queue[head]
		head += 1
		for q in _neighbors(p):
			if prev.has(q): continue
			prev[q] = p
			queue.append(q)
	return {"cells":queue,"prev":prev,"far":queue[-1]}

func _connect() -> void:
	var cells := _floors()
	if cells.is_empty(): return
	var visited: Dictionary = {}
	var comps: Array = []
	for p in cells:
		if visited.has(p): continue
		var group: Array = _flood(p).cells
		for q in group: visited[q] = true
		comps.append(group)
	comps.sort_custom(func(a,b): return a.size()>b.size())
	var base: Array = comps[0]
	for i in range(1,comps.size()):
		var group: Array = comps[i]
		var best := INF
		var u: Vector2i = group[0]
		var v: Vector2i = base[0]
		var stride := maxi(1,base.size()/600)
		for s in group:
			for j in range(0,base.size(),stride):
				var t: Vector2i = base[j]
				var d: int = (s as Vector2i).distance_squared_to(t)
				if d < best:
					best = d
					u = s
					v = t
		_passage(u,v,themes[_idx(u)])
		base.append_array(group)

func _add(type: String,id: String,p: Vector2i,props: Dictionary = {},reserve: bool = true) -> void:
	var info := {"type":type,"id":id,"x":p.x,"y":p.y}
	info.merge(props)
	objects.append(info)
	if type in ["lever","button"]:
		mounted[p+D4[props.side]] = true
	if reserve: taken[p] = true

func _potion() -> String:
	return "potion_health" if rng.randf() < 0.62 else "potion_mana"

func _gear(force_rare := false) -> String:
	var bases := ["sword","axe","dagger","bow","shield","helmet","chainmail","boots","ring","amulet","scroll"]
	var b: String = bases[rng.randi_range(0,bases.size()-1)]
	var def: Dictionary = registry[b]
	var roll := rng.randf()
	var cursed := minf(0.1,0.04+0.01*level_depth)
	var rare := minf(0.3,0.06+0.03*level_depth)
	var uncommon := minf(0.45,0.25+0.02*level_depth)
	var rarity := "rare" if force_rare else ("cursed" if roll<cursed else ("rare" if roll<cursed+rare else ("uncommon" if roll<cursed+rare+uncommon else "common")))
	if rarity=="common": return b
	var item := def.duplicate(true)
	var bonus: Dictionary = item.get("bonus",{}).duplicate(true)
	var pool: Array = []
	for affix in AFFIX:
		if affix[2]=="any" or (affix[2]=="weapon" and item.has("attack")) or (affix[2]=="armor" and item.has("armor")): pool.append(affix)
	pool = _shuffle(pool)
	var names: Array[String] = []
	var boost := 2.0 if rarity=="cursed" else (1.15 if rarity=="rare" else 1.0)
	var chosen: Array = []
	for i in range(2 if rarity=="rare" else 1):
		var a: Array = pool[i]
		chosen.append(a[0])
		names.append(a[1])
		bonus[a[0]] = int(bonus.get(a[0],0)) + maxi(1,roundi((rng.randf_range(a[3],a[4])+a[5]*(level_depth-1))*boost))
	item.name = item.name + " " + " и ".join(names)
	if rarity=="cursed":
		for c in _shuffle(CURSES):
			if c[0] in chosen: continue
			bonus[c[0]] = int(bonus.get(c[0],0)) - maxi(1,roundi(rng.randf_range(c[1],c[2])+0.5*(level_depth-1)))
			break
		item.name = {"m":"Проклятый","f":"Проклятая","n":"Проклятое","p":"Проклятые"}[item.get("gender","m")] + " " + item.name[0].to_lower() + item.name.substr(1)
		item.description += " От него веет холодом — надев, уже не снимешь."
		item.cursed = true
	item.bonus = bonus
	item.rarity = rarity
	item.base = b
	serial += 1
	item.id = "%s~%s-%s" % [b,level_depth,serial]
	registry[item.id] = item
	return item.id

func _wall_side(p: Vector2i, forbidden: Vector2i = Vector2i(-1,-1)) -> int:
	for d in _shuffle([0,1,2,3]):
		if p+D4[d] != forbidden and not _open(p+D4[d]): return d
	return -1

func _alcove(path: Array[Vector2i], index: int, mode: String, ordinal: int = 0) -> bool:
	var start_index := maxi(4,index-8)
	var end_index := mini(path.size()-4,index+9)
	for i in range(start_index,end_index):
		var p := path[i]
		for d in _shuffle(D4):
			var neck: Vector2i = p + d
			var prize: Vector2i = p+d*2
			if not _interior(prize) or _open(neck) or _open(prize) or taken.has(neck) or taken.has(prize) or mounted.has(neck) or mounted.has(prize): continue
			if _neighbors(neck).size()!=1 or _neighbors(prize).size()!=0: continue
			var wall_side := _wall_side(p,neck)
			if mode!="lock" and (wall_side < 0 or taken.has(p)): continue
			var t: int = themes[_idx(p)]
			var suffix := mode if ordinal == 0 else "%s-%d" % [mode,ordinal]
			_carve(neck,t)
			_carve(prize,t)
			if mode=="secret":
				overrides[neck] = SECRET[t]
				_add("secret","side-"+suffix,neck)
				_add("button","button-"+suffix,p,{"side":wall_side,"targets":["side-"+suffix]})
			elif mode=="gate":
				_add("door","side-"+suffix,neck,{"kind":"gate"})
				var lever_point := path[maxi(1,i-2)]
				var lever_side := _wall_side(lever_point,neck)
				if lever_side < 0 or taken.has(lever_point):
					_add("plate","plate-"+suffix,p,{"mode":"once","targets":["side-"+suffix]})
				else:
					_add("lever","lever-"+suffix,lever_point,{"side":lever_side,"targets":["side-"+suffix]})
			else:
				_add("door","side-"+suffix,neck,{"kind":"wood","lock":"key"})
				var key_point := path[maxi(1,i-4)]
				_add("item","side-key",key_point,{"item":"key"},false)
			_add("chest","chest-"+suffix,prize,{"facing":D4.find(-d),"loot":[_gear(mode=="secret"),_potion()]})
			return true
	return false

func _populate(start: Vector2i,end: Vector2i,path: Array[Vector2i],protected: Dictionary,base_floors: Array[Vector2i]) -> void:
	if path.size()>18:
		_alcove(path,floori(path.size()*0.22),"lock")
		_alcove(path,floori(path.size()*0.48),"gate")
		var secret_count := clampi(1+floori(level_depth/3.0),1,7)
		for j in range(secret_count):
			_alcove(path,floori(path.size()*lerpf(0.74,0.12,float(j)/float(secret_count))),"secret",j)
	# Place optional wooden doors on the route; none require a key.
	var last_door := 0
	var count := 0
	for i in range(6,path.size()-4):
		var p := path[i]
		var near := _neighbors(p)
		if i-last_door > 8 and near.size()==2 and near[0]+near[1]==p*2 and not taken.has(p) and rng.randf()<0.13:
			count += 1
			_add("door","door-%s"%count,p,{"kind":"wood"})
			last_door=i
	var guarding := _flood(end).prev as Dictionary
	var near_exit: Array[Vector2i] = []
	for p in guarding:
		if p==end or taken.has(p): continue
		var distance := 0
		var step: Vector2i = p
		while step != end and distance <= 5:
			step = guarding[step]
			distance += 1
		if distance <= 5: near_exit.append(p)
	near_exit.assign(_shuffle(near_exit))
	if not near_exit.is_empty():
		var g: Vector2i = near_exit.pop_back()
		_add("monster","guard",g,{"kind":"skeleton" if themes[_idx(g)] in [1,2,5] else "troll","level":level_depth+1,"drops":[_gear()]})
	if level_depth%5==0 and not near_exit.is_empty():
		var boss: Vector2i = near_exit.pop_back()
		_add("monster","boss",boss,{"kind":"succubus","level":maxi(1,level_depth-2),"drops":[_gear(true),"potion_health"]})
	var points := _shuffle(base_floors)
	var filled := {"chest":0,"trap":0,"item":0,"monster":0}
	var total := base_floors.size()
	var limits := {"chest":clampi(total/140,4,14),"trap":maxi(2,total/240),"item":maxi(3,total/150),"monster":mini(70,roundi(float(total)/maxf(38,72-level_depth*4)))}
	for p in points:
		if taken.has(p) or (start as Vector2i).distance_squared_to(p)<28: continue
		var n := _neighbors(p).size()
		var mode := ""
		var chance := rng.randf()
		if chance < 0.20 and n<=2 and not protected.has(p) and filled.chest<limits.chest: mode="chest"
		elif chance < 0.36 and n==2 and filled.trap<limits.trap: mode="trap"
		elif chance < 0.47 and filled.item<limits.item: mode="item"
		elif filled.monster<limits.monster: mode="monster"
		if mode.is_empty(): continue
		filled[mode]+=1
		var id := "%s-%s" % [mode,filled[mode]]
		match mode:
			"chest": _add(mode,id,p,{"facing":D4.find(_neighbors(p)[0]-p),"loot":[_gear(),_potion()]})
			"trap": _add(mode,id,p,{"damage":[2+level_depth,4+level_depth*2]})
			"item": _add(mode,id,p,{"item":_potion()})
			"monster":
				var options: Array = MONSTERS[themes[_idx(p)]]
				var kind: String = options[rng.randi_range(0,options.size()-1)]
				if kind=="succubus": kind="troll"
				if kind=="troll" and level_depth < 2 and rng.randf()<0.7: kind="rat"
				var level := level_depth+(1 if rng.randf()<0.2 else 0)
				var drops := [_potion()] if rng.randf()<0.3 else ([_gear()] if rng.randf()<0.12 else [])
				_add(mode,id,p,{"kind":kind,"facing":rng.randi_range(0,3),"level":level,"drops":drops})
	for i in range(0,path.size(),5):
		_add_torch(path[i])
	for p in points:
		if torches.size()>=clampi(base_floors.size()/26,20,110): break
		if rng.randf()<0.21: _add_torch(p)

func _add_torch(p: Vector2i) -> void:
	var side := _wall_side(p)
	if side < 0 or overrides.has(p+D4[side]) or mounted.has(p+D4[side]): return
	for flame in torches:
		if absi(flame.x-p.x)+absi(flame.y-p.y) < 3: return
	torches.append({"x":p.x,"y":p.y,"side":side,"flame":"cursed" if themes[_idx(p)]==5 else "fire"})
