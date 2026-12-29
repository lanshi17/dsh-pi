{
  "targets": [
    {
      "target_name": "hotkeys_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/hotkeys/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/hotkeys/build"],
      "defines": ["NODE_GYP_MODULE_NAME=hotkeys_shadow"]
    }
  ]
}
