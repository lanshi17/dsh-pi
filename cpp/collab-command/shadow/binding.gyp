{
  "targets": [
    {
      "target_name": "collab_command_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/collab-command/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/collab-command/build"],
      "defines": ["NODE_GYP_MODULE_NAME=collab_command_shadow"]
    }
  ]
}
