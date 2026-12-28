{
  "targets": [
    {
      "target_name": "command_progress_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/command-progress/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/command-progress/build"],
      "defines": ["NODE_GYP_MODULE_NAME=command_progress_shadow"]
    }
  ]
}
