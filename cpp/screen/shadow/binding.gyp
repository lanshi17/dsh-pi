{
  "targets": [
    {
      "target_name": "screen_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/screen/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/screen/build"],
      "defines": ["NODE_GYP_MODULE_NAME=screen_shadow"]
    }
  ]
}
