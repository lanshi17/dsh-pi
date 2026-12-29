{
  "targets": [
    {
      "target_name": "lines_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/lines/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/lines/build"],
      "defines": ["NODE_GYP_MODULE_NAME=lines_shadow"]
    }
  ]
}
