{
  "targets": [
    {
      "target_name": "host_commands_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/host-commands/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/host-commands/build"],
      "defines": ["NODE_GYP_MODULE_NAME=host_commands_shadow"]
    }
  ]
}
