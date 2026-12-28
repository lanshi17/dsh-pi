{
  "targets": [
    {
      "target_name": "workspace_default_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/workspace-default/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/workspace-default/build"],
      "defines": ["NODE_GYP_MODULE_NAME=workspace_default_shadow"]
    }
  ]
}
