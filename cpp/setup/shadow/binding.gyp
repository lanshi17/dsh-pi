{
  "targets": [
    {
      "target_name": "setup_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/setup/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/setup/build"],
      "defines": ["NODE_GYP_MODULE_NAME=setup_shadow"]
    }
  ]
}
