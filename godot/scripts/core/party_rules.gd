extends RefCounted

const GEAR := ["head", "neck", "body", "finger", "feet"]
const FISTS := {"name": "Кулаки", "damage": [1, 2], "attack": {"kind": "melee", "cooldown": 1.6}}

static func stats(run, index: int) -> Dictionary:
	if index < 0 or index >= run.heroes.size():
		return {}
	var h: Dictionary = run.heroes[index]
	var d: Dictionary = h.def
	var sum := {}
	var active: Array[Dictionary] = []
	for id in h.hands:
		if id != null and run.items[id].get("slot") == "hand": active.append(run.items[id])
	for id in h.equip.values():
		if id != null: active.append(run.items[id])
	for it in active:
		sum["armor"] = sum.get("armor", 0) + int(it.get("armor", 0))
		for key in it.get("bonus", {}):
			sum[key] = sum.get(key, 0) + int(it.bonus[key])
	var s := {}
	for k in ["str", "dex", "vit", "wil"]:
		s[k] = int(d.attrs[k]) + (int(h.level) - 1 if d.primary == k else 0) + int(sum.get(k, 0))
	s.maxHp = maxi(1, int(d.hpBase) + (s.vit-10)*3 + (int(h.level)-1)*int(d.hpPerLevel) + int(sum.get("hp",0)))
	s.maxMp = maxi(0, int(d.mpBase) + (s.wil-10)*2 + (int(h.level)-1)*int(d.mpPerLevel) + int(sum.get("mp",0)))
	s.armor = int(sum.get("armor",0))
	s.evasion = maxi(0,s.dex-10) + int(sum.get("evasion",0))
	s.accuracy = (s.dex-10)*2 + int(sum.get("accuracy",0))
	s.meleeBonus = floori((s.str-10)/2.0)
	s.rangedBonus = floori((s.dex-10)/2.0)
	s.spellBonus = floori((s.wil-10)/2.0)
	s.speed = mini(50,int(sum.get("speed",0)))
	return s

static func weapon(run, index: int, hand: int) -> Dictionary:
	if index < 0 or index >= run.heroes.size() or hand < 0 or hand > 1:
		return {}
	var h: Dictionary = run.heroes[index]
	var id: Variant = h.hands[hand]
	var w: Dictionary = FISTS if id == null else run.items.get(id,{})
	if not w.has("attack"):
		return {}
	var s := stats(run,index)
	var a: Dictionary = w.attack
	var bonus := int(w.get("bonus",{}).get("damage",0)) + int(s[{"melee":"meleeBonus","ranged":"rangedBonus","spell":"spellBonus"}[a.kind]])
	return {"name":w.name,"kind":a.kind,"min":maxi(1,int(w.damage[0])+bonus),"max":maxi(1,int(w.damage[1])+bonus),
		"cooldown":snappedf(float(a.cooldown)*(1.0-float(s.speed)/100.0),0.01),"mana":int(a.get("mana",0)),
		"range":1 if a.kind=="melee" else int(a.get("range",6))}

static func valid(run, r: Dictionary) -> bool:
	match r.get("kind"):
		"bag": return int(r.get("index",-1)) in range(run.bag.size())
		"hand": return int(r.get("hero",-1)) in range(run.heroes.size()) and int(r.get("hand",-1)) in [0,1]
		"equip": return int(r.get("hero",-1)) in range(run.heroes.size()) and r.get("slot") in GEAR
	return false

static func get_slot(run, r: Dictionary) -> Variant:
	if not valid(run,r):
		return null
	match r.kind:
		"bag": return run.bag[int(r.index)]
		"hand": return run.heroes[int(r.hero)].hands[int(r.hand)]
		"equip": return run.heroes[int(r.hero)].equip[r.slot]
	return null

static func set_slot(run, r: Dictionary, id: Variant) -> void:
	match r.kind:
		"bag": run.bag[int(r.index)] = id
		"hand": run.heroes[int(r.hero)].hands[int(r.hand)] = id
		"equip": run.heroes[int(r.hero)].equip[r.slot] = id

static func add(run, id: String) -> bool:
	var i: int = run.bag.find(null)
	if i < 0:
		return false
	run.bag[i] = id
	return true

static func consume(run, id: String) -> bool:
	var q: int = run.bag.find(id)
	if q >= 0:
		run.bag[q] = null
		return true
	for h in run.heroes:
		q = h.hands.find(id)
		if q >= 0:
			h.hands[q] = null
			return true
	return false

static func swap(run, origin: Dictionary, target: Dictionary) -> Array:
	if origin == target or not valid(run,origin) or not valid(run,target):
		return []
	var a: Variant = get_slot(run,origin)
	var b: Variant = get_slot(run,target)
	if a == null:
		return []
	if (target.kind == "equip" and run.items[a].slot != target.slot) or (b != null and origin.kind == "equip" and run.items[b].slot != origin.slot):
		return [run.message("Предмет не подходит к этому месту экипировки.")]
	for ref in [origin,target]:
		if ref.kind == "bag":
			continue
		var id: Variant = get_slot(run,ref)
		var h: Dictionary = run.heroes[int(ref.hero)]
		if id != null and run.items[id].get("cursed",false):
			return [run.message("%s: проклятие не отпускает героя %s!" % [run.items[id].name,h.name])]
		if h.hp <= 0:
			return [run.message("%s без сознания." % h.name)]
	set_slot(run,target,a)
	set_slot(run,origin,b)
	for ref in [origin,target]:
		if ref.kind != "bag":
			var h: Dictionary = run.heroes[int(ref.hero)]
			var s := stats(run,int(ref.hero))
			h.hp = mini(h.hp,s.maxHp)
			h.mp = mini(h.mp,s.maxMp)
	var events: Array = [run.sound(run.items[a].sound,run.pos)]
	if target.kind != "bag" and run.items[a].get("cursed",false):
		events.append(run.message("%s: проклятие закрепилось. Снять уже не выйдет." % run.items[a].name))
	return events

static func drink(run, origin: Dictionary, index: int) -> Dictionary:
	if not valid(run,origin) or index < 0 or index >= run.heroes.size():
		return {"ok":false,"events":[]}
	var id: Variant = get_slot(run,origin)
	if id == null:
		return {"ok":false,"events":[]}
	var it: Dictionary = run.items[id]
	if not it.has("heal") and not it.has("mana"):
		return {"ok":false,"events":[run.message("%s — это нельзя выпить." % it.name)]}
	var h: Dictionary = run.heroes[index]
	if h.hp <= 0:
		return {"ok":false,"events":[run.message("%s без сознания и не может пить." % h.name)]}
	var s := stats(run,index)
	var hp0 := int(h.hp)
	var mp0 := int(h.mp)
	h.hp = mini(s.maxHp,hp0 + int(it.get("heal",0)))
	h.mp = mini(s.maxMp,mp0 + int(it.get("mana",0)))
	set_slot(run,origin,null)
	var parts: Array[String] = []
	if h.hp > hp0: parts.append("+%s здоровья" % (h.hp-hp0))
	if h.mp > mp0: parts.append("+%s маны" % (h.mp-mp0))
	return {"ok":true,"events":[run.sound("drink",run.pos),run.message("%s: %s" % [h.name,", ".join(parts) if not parts.is_empty() else "ничего не изменилось"])]}

static func xp(run, amount: int) -> Array:
	var alive := 0
	for h in run.heroes:
		if h.hp > 0: alive += 1
	var events := []
	for i in range(run.heroes.size()):
		var h: Dictionary = run.heroes[i]
		if h.hp <= 0:
			continue
		h.xp += maxi(1,roundi(float(amount)/float(alive)))
		while h.xp >= 25*h.level*(h.level+1):
			var before := stats(run,i)
			h.level += 1
			var after := stats(run,i)
			h.hp += after.maxHp-before.maxHp
			h.mp += after.maxMp-before.maxMp
			events.append(run.message("%s — уровень %s!" % [h.name,h.level]))
			events.append({"type":"levelUp","hero":i})
	return events
