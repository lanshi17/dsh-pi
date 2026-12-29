{
  "targets": [
    {
      "target_name": "workflow_commands_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/workflow-commands/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/workflow-commands/build"],
      "defines": ["NODE_GYP_MODULE_NAME=workflow_commands_shadow"]
    }
  ]
}
