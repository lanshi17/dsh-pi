{
  "targets": [
    {
      "target_name": "recorder_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/recorder/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/recorder/build"],
      "defines": ["NODE_GYP_MODULE_NAME=recorder_shadow"]
    }
  ]
}
