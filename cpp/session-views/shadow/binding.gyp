{
  "targets": [
    {
      "target_name": "session_views_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/session-views/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/session-views/build"],
      "defines": ["NODE_GYP_MODULE_NAME=session_views_shadow"]
    }
  ]
}
