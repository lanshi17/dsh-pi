{
  "targets": [
    {
      "target_name": "slash_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/slash/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/slash/build"],
      "defines": ["NODE_GYP_MODULE_NAME=slash_shadow"]
    }
  ]
}
