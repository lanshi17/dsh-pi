{
  "targets": [
    {
      "target_name": "agents_command_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/agents-command/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/agents-command/build"],
      "defines": ["NODE_GYP_MODULE_NAME=agents_command_shadow"]
    }
  ]
}
