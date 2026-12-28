{
  "targets": [
    {
      "target_name": "pause_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/pause/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/pause/build"],
      "defines": ["NODE_GYP_MODULE_NAME=pause_shadow"]
    }
  ]
}
