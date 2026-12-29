{
  "targets": [
    {
      "target_name": "window_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/window/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/window/build"],
      "defines": ["NODE_GYP_MODULE_NAME=window_shadow"]
    }
  ]
}
