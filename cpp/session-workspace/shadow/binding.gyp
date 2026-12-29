{
  "targets": [
    {
      "target_name": "session_workspace_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/session-workspace/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/session-workspace/build"],
      "defines": ["NODE_GYP_MODULE_NAME=session_workspace_shadow"]
    }
  ]
}
