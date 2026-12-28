{
  "targets": [
    {
      "target_name": "custom_commands_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/custom-commands/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/custom-commands/build"],
      "defines": ["NODE_GYP_MODULE_NAME=custom_commands_shadow"]
    }
  ]
}
