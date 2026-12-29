{
  "targets": [
    {
      "target_name": "chat_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/tui-chat/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/tui-chat/build"],
      "defines": ["NODE_GYP_MODULE_NAME=chat_shadow"]
    }
  ]
}
