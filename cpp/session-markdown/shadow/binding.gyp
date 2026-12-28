{
  "targets": [
    {
      "target_name": "session_markdown_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/session-markdown/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/session-markdown/build"],
      "defines": ["NODE_GYP_MODULE_NAME=session_markdown_shadow"]
    }
  ]
}
