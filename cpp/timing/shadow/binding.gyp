{
  "targets": [
    {
      "target_name": "timing_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/timing/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/timing/build"],
      "defines": ["NODE_GYP_MODULE_NAME=timing_shadow"]
    }
  ]
}
