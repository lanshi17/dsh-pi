{
  "targets": [
    {
      "target_name": "stats_command_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/stats-command/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/stats-command/build"],
      "defines": ["NODE_GYP_MODULE_NAME=stats_command_shadow"]
    }
  ]
}
