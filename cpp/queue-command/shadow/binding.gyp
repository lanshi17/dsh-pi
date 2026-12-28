{
  "targets": [
    {
      "target_name": "queue_command_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/queue-command/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/queue-command/build"],
      "defines": ["NODE_GYP_MODULE_NAME=queue_command_shadow"]
    }
  ]
}
