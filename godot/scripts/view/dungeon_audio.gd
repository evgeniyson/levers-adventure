extends Node3D
var sound_state := 0
var count: Dictionary = {}
var music: AudioStreamPlayer
var torch: AudioStreamPlayer
var loaded: Dictionary = {}
var track := 0
var active := false
const TRACKS := ["music_dungeon","music_isawit"]

func _ready() -> void:
	var cfg := ConfigFile.new()
	if cfg.load("user://settings.cfg")==OK:
		sound_state = clampi(int(cfg.get_value("audio","mode",0)),0,2)
	var parsed = JSON.parse_string(FileAccess.get_file_as_string("res://audio/manifest.json"))
	if parsed is Dictionary:
		count = parsed
	music = AudioStreamPlayer.new()
	music.volume_db = -25
	music.finished.connect(_music)
	add_child(music)
	torch = AudioStreamPlayer.new()
	torch.volume_db = -55
	torch.finished.connect(_torch)
	add_child(torch)

func _resource(id: String) -> AudioStream:
	if not loaded.has(id):
		var path := "res://audio/" + id + ".mp3"
		loaded[id] = load(path) if ResourceLoader.exists(path) else null
	return loaded[id]

func label() -> String:
	return ["Звук: всё","Без музыки","Звук: выкл."][sound_state]

func cycle() -> String:
	sound_state = (sound_state+1)%3
	var cfg := ConfigFile.new()
	cfg.load("user://settings.cfg")
	cfg.set_value("audio","mode",sound_state)
	cfg.save("user://settings.cfg")
	if sound_state!=0:
		music.stop()
	else:
		_music()
	if sound_state==2:
		torch.stop()
	elif not torch.playing:
		_torch()
	return label()

func start() -> void:
	active = true
	_music()
	_torch()

func stop() -> void:
	active = false
	music.stop()
	torch.stop()

func _music() -> void:
	if not active or sound_state != 0 or music.playing:
		return
	music.stream = _resource(TRACKS[track])
	track = (track+1)%TRACKS.size()
	if music.stream != null:
		music.play()

func _torch() -> void:
	if not active or sound_state==2 or torch.playing:
		return
	torch.stream = _resource("torch")
	if torch.stream:
		torch.play()

func set_torch_distance(distance: float) -> void:
	torch.volume_db = lerpf(-18.0,-54.0,clampf(distance / 8.0,0.0,1.0))

func effect(id: String, at = null) -> void:
	if sound_state==2:
		return
	var piece := "%s_%d" % [id, randi_range(0,maxi(0,int(count.get(id,1))-1))]
	var stream := _resource(piece)
	if stream == null:
		return
	if at is Vector2i:
		var s := AudioStreamPlayer3D.new()
		s.stream = stream
		s.unit_size = 3.5
		s.max_distance = 15
		s.volume_db = -10
		add_child(s)
		s.position = Vector3(at.x*2.0,1.0,at.y*2.0)
		s.finished.connect(s.queue_free)
		s.play()
	else:
		var s := AudioStreamPlayer.new()
		s.stream = stream
		s.volume_db = -12
		add_child(s)
		s.finished.connect(s.queue_free)
		s.play()
