{
  "targets": [
    {
      "target_name": "session_preview_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/session-preview/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/session-preview/build"],
      "defines": ["NODE_GYP_MODULE_NAME=session_preview_shadow"]
    }
  ]
}
