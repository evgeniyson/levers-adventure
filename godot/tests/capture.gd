extends SceneTree
## Use a graphical Godot process; --headless has no framebuffer.
func _initialize() -> void:
	call_deferred("_capture")

func _capture() -> void:
	var game := (load("res://scenes/main.tscn") as PackedScene).instantiate()
	root.add_child(game)
	await process_frame
	await create_timer(0.45).timeout
	root.get_texture().get_image().save_png("user://Levers_Menu.png")
	game._start("capture", false, [], "")
	await create_timer(0.7).timeout
	root.get_texture().get_image().save_png("user://Levers_Crypt.png")
	game._enter("map", {})
	await create_timer(0.25).timeout
	root.get_texture().get_image().save_png("user://Levers_Map.png")
	game.audio.stop()
	await create_timer(0.10).timeout
	print("CAPTURE_OK")
	quit()
