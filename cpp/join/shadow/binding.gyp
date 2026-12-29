{
  "targets": [
    {
      "target_name": "join_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/join/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/join/build"],
      "defines": ["NODE_GYP_MODULE_NAME=join_shadow"]
    }
  ]
}
