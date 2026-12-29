{
  "targets": [
    {
      "target_name": "session_family_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/session-family/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/session-family/build"],
      "defines": ["NODE_GYP_MODULE_NAME=session_family_shadow"]
    }
  ]
}
