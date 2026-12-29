{
  "targets": [
    {
      "target_name": "host_info_commands_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/host-info-commands/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/host-info-commands/build"],
      "defines": ["NODE_GYP_MODULE_NAME=host_info_commands_shadow"]
    }
  ]
}
