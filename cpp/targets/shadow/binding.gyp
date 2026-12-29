{
  "targets": [
    {
      "target_name": "targets_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/targets/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/targets/build"],
      "defines": ["NODE_GYP_MODULE_NAME=targets_shadow"]
    }
  ]
}
