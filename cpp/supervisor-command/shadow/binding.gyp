{
  "targets": [
    {
      "target_name": "supervisor_command_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/supervisor-command/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/supervisor-command/build"],
      "defines": ["NODE_GYP_MODULE_NAME=supervisor_command_shadow"]
    }
  ]
}
