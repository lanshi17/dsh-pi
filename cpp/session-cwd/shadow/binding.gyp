{
  "targets": [
    {
      "target_name": "session_cwd_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/session-cwd/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/session-cwd/build"],
      "defines": ["NODE_GYP_MODULE_NAME=session_cwd_shadow"]
    }
  ]
}
