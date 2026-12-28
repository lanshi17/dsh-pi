{
  "targets": [
    {
      "target_name": "status_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/status/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/status/build"],
      "defines": ["NODE_GYP_MODULE_NAME=status_shadow"]
    }
  ]
}
