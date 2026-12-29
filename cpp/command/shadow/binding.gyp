{
  "targets": [
    {
      "target_name": "command_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/command/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/command/build"],
      "defines": ["NODE_GYP_MODULE_NAME=command_shadow"]
    }
  ]
}
