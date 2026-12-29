{
  "targets": [
    {
      "target_name": "session_html_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/session-html/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/session-html/build"],
      "defines": ["NODE_GYP_MODULE_NAME=session_html_shadow"]
    }
  ]
}
