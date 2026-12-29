{
  "targets": [
    {
      "target_name": "entry_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/app-entry/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/app-entry/build"],
      "defines": ["NODE_GYP_MODULE_NAME=entry_shadow"]
    }
  ]
}
