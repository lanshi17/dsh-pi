{
  "targets": [
    {
      "target_name": "theme_command_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/theme-command/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/theme-command/build"],
      "defines": ["NODE_GYP_MODULE_NAME=theme_command_shadow"]
    }
  ]
}
