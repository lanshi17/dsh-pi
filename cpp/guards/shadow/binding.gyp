{
  "targets": [
    {
      "target_name": "guards_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/guards/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/guards/build"],
      "defines": ["NODE_GYP_MODULE_NAME=guards_shadow"]
    }
  ]
}
