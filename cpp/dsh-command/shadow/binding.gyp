{
  "targets": [
    {
      "target_name": "command_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/dsh-command/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/dsh-command/build"],
      "defines": ["NODE_GYP_MODULE_NAME=command_shadow"]
    }
  ]
}
