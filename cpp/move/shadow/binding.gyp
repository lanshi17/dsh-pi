{
  "targets": [
    {
      "target_name": "move_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/move/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/move/build"],
      "defines": ["NODE_GYP_MODULE_NAME=move_shadow"]
    }
  ]
}
