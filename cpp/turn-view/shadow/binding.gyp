{
  "targets": [
    {
      "target_name": "turn_view_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/turn-view/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/turn-view/build"],
      "defines": ["NODE_GYP_MODULE_NAME=turn_view_shadow"]
    }
  ]
}
