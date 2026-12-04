extends SceneTree

const Run := preload("res://scripts/core/dungeon_run.gd")
const DIRS := [Vector2i.UP, Vector2i.RIGHT, Vector2i.DOWN, Vector2i.LEFT]
var errors := 0

func check(ok: bool, label: String) -> void:
	if not ok:
		errors += 1
		push_error(label)

func _initialize() -> void:
	var r := Run.new()
	r.start_game("story")
	check(r.pos == Vector2i(3,17) and r.facing==0,"authored start")
	check(r.map.size() == 19 and r.objects.size()==31,"authored map dimensions and objects")
	check(r.heroes[0].name=="Торвик" and r.heroes[0].hp==48 and r.bag.size()==32,"default party")
	check(r.tile_at(3,17)=="." and r.tile_at(-1,5)=="#","tile lookup and borders")
	check(r.time == 0 and not r.seen.is_empty(),"idle time and exploration")
	r.act("forward")
	check(r.time==1 and r.pos == Vector2i(3,16),"turn-based forward")
	r.act("interact")
	check(r.bag.count("potion_health")==2 and not r.objects.has("i_potion1"),"front floor pickup")
	r.act("forward")
	r.act("forward")
	r.act("forward")
	r.act("forward")
	check(r.pos==Vector2i(3,12),"crawl to closed door")
	r.act("forward")
	check(r.pos==Vector2i(3,12),"closed door collision")
	r.act("interact")
	r.act("forward")
	check(r.pos==Vector2i(3,11) and r.objects.d_start.open,"open door and traverse")

	var q := Run.new()
	q.start_game("fixture")
	q._load_level({"name":"fixture","map":["########","#......#","###.####","#......#","###.####","#....S.#","########"],"start":{"x":3,"y":3,"dir":0},
		"torches":[],"objects":[
			{"type":"lever","id":"lever","x":3,"y":3,"side":0,"targets":["gate"]},
			{"type":"door","id":"gate","x":3,"y":2,"kind":"gate"},
			{"type":"door","id":"lock","x":3,"y":4,"kind":"wood","lock":"key"},
			{"type":"chest","id":"chest","x":4,"y":3,"facing":3,"loot":["key","sword"]},
			{"type":"plate","id":"plate","x":2,"y":3,"mode":"toggle","targets":["secret"]},
			{"type":"secret","id":"secret","x":5,"y":5},
			{"type":"trap","id":"trap","x":3,"y":1,"damage":[3,3]},
			{"type":"monster","id":"rat","x":4,"y":1,"kind":"rat"}]})
	q.objects.rat.readyAt = 999.0
	check(not q.is_walkable(3,2) and not q.is_walkable(3,4) and q.is_solid(5,5),"dynamic blockers")
	q.act("interact")
	check(q.objects.gate.open and q.objects.lever.on,"lever target")
	q.act("left")
	check(not q.is_solid(5,5) and q.objects.plate.used,"plate and secret")
	q.act("right")
	q.act("turn_right")
	q.act("interact")
	check(q.objects.chest.open and q.bag.has("key"),"chest loot")
	q.act("turn_right")
	q.act("interact")
	check(q.objects.lock.open and not q.bag.has("key"),"key consumed once")
	q.act("turn_right")
	q.act("turn_right")
	q.act("forward")
	var hp_before: int = q.heroes[2].hp
	q.act("forward")
	check(q.objects.trap.fired >= 1 and q.heroes[2].hp <= hp_before-2,"trap and rear mitigation")
	q.act("turn_right")
	var hit_time := q.time
	q.act("attack",{"hero":3,"hand":0})
	check(q.time==hit_time,"rear melee does not spend time")
	var mp_before: int = q.heroes[3].mp
	q.act("attack",{"hero":3,"hand":1})
	check(q.heroes[3].mp==mp_before-4 and q.time>hit_time,"rear spell and mana")
	q.bag[5] = "cursed_sword"
	q.act("swap",{"from":{"kind":"bag","index":5},"to":{"kind":"hand","hero":0,"hand":0}})
	q.act("swap",{"from":{"kind":"hand","hero":0,"hand":0},"to":{"kind":"bag","index":5}})
	check(q.heroes[0].hands[0]=="cursed_sword","curse persists in hand")
	q.heroes[2].hp=5
	q.act("drink",{"from":{"kind":"bag","index":0},"hero":2})
	check(q.bag[0]==null and q.heroes[2].hp>5,"potion consumed")

	for style in ["rooms","caves","catacombs","mine","mixed"]:
		var a := Run.new()
		var b := Run.new()
		a.start_game("test reproducible",true,1,[],style)
		b.start_game("test reproducible",true,1,[],style)
		check(a.level_kind==style and a.map==b.map and a.objects==b.objects,"seed reproducibility and style: "+style)
		check(_can_route(a),"passable route from start to stairs: "+style)
		check(not a.torches.is_empty() and not a.objects.is_empty(),"populated: "+style)
		for o in a.objects.values():
			if o.type in ["lever","button"]:
				var mount: Vector2i = a.where(o)+DIRS[o.side]
				check(a.is_solid(mount.x,mount.y),"wall switch attached: "+style)
			if o.get("targets") != null:
				for id in o.targets:
					check(a.objects.has(id),"switch target present: "+style)
			for id in o.get("loot",[])+o.get("drops",[]):
				check(a.items.has(id),"loot registered: "+style)
	for d in [2,5,10,20]:
		for style in ["rooms","caves","catacombs","mine","mixed"]:
			var v := Run.new()
			v.start_game("topology "+str(d),true,d,[],style)
			check(_can_route(v),"deep route: %s %d" % [style,d])
			for o in v.objects.values():
				if o.type in ["lever","button"]:
					var mount: Vector2i = v.where(o) + DIRS[o.side]
					check(v.is_solid(mount.x,mount.y),"deep mounted mechanism: %s %d" % [style,d])
	var stairs_test := Run.new()
	stairs_test.start_game("stairs")
	stairs_test._load_level({"name":"stairs","map":["#####","#...#","#####"],"start":{"x":1,"y":1,"dir":1},"torches":[],"objects":[{"type":"stairs","id":"stairs","x":2,"y":1}]})
	stairs_test.bag[1] = "amulet"
	var descend := stairs_test.act("forward")
	check(stairs_test.depth==2 and stairs_test.bag[1]=="amulet" and descend.any(func(e): return e.type=="floorChanged"),"stairs action descends and preserves inventory")
	var lost := Run.new()
	lost.start_game("dead")
	for h in lost.heroes:
		h.hp = 0
	var game_over := lost.act("wait")
	check(lost.dead and game_over.any(func(e): return e.type=="gameOver"),"game over when entire party is down")
	r.act("wait")
	var retain_hp: int = r.heroes[0].hp
	r.advance_floor()
	check(r.depth==2 and r.level_kind=="caves" and r.time==0 and r.heroes[0].hp==retain_hp,"floor traversal preserves party")
	var boss := Run.new()
	boss.start_game("midpoint",true,5)
	check(boss.objects.has("boss") and boss.objects.boss.level==3 and boss.objects.guard.level==6,"every fifth floor boss")
	print("CORE TESTS: " + ("PASS" if errors==0 else "%s failed" % errors))
	quit(0 if errors==0 else 1)

func _can_route(run) -> bool:
	var obstacles := {}
	var end := Vector2i.ZERO
	for o in run.objects.values():
		var p := Vector2i(int(o.x),int(o.y))
		if o.type == "stairs": end=p
		if o.type in ["chest","secret"] or (o.type=="door" and (o.kind=="gate" or o.locked)):
			obstacles[p]=true
	var queue: Array[Vector2i] = [run.pos]
	var visited: Dictionary = {run.pos:true}
	var head := 0
	while head < queue.size():
		var current := queue[head]
		head += 1
		if current==end: return true
		for d in DIRS:
			var p: Vector2i = current+d
			if visited.has(p) or obstacles.has(p) or not run.base_open(p): continue
			queue.append(p)
			visited[p]=true
	return false
