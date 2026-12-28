{
  "targets": [
    {
      "target_name": "handoff_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/handoff/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/handoff/build"],
      "defines": ["NODE_GYP_MODULE_NAME=handoff_shadow"]
    }
  ]
}
