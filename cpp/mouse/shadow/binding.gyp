{
  "targets": [
    {
      "target_name": "mouse_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/mouse/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/mouse/build"],
      "defines": ["NODE_GYP_MODULE_NAME=mouse_shadow"]
    }
  ]
}
