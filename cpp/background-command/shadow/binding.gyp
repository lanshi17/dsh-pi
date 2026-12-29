{
  "targets": [
    {
      "target_name": "background_command_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/background-command/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/background-command/build"],
      "defines": ["NODE_GYP_MODULE_NAME=background_command_shadow"]
    }
  ]
}
