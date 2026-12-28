{
  "targets": [
    {
      "target_name": "clipboard_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/clipboard/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/clipboard/build"],
      "defines": ["NODE_GYP_MODULE_NAME=clipboard_shadow"]
    }
  ]
}
