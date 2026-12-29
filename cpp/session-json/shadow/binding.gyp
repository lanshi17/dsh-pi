{
  "targets": [
    {
      "target_name": "session_json_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/session-json/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/session-json/build"],
      "defines": ["NODE_GYP_MODULE_NAME=session_json_shadow"]
    }
  ]
}
