{
  "targets": [
    {
      "target_name": "tool_label_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/tool-label/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/tool-label/build"],
      "defines": ["NODE_GYP_MODULE_NAME=tool_label_shadow"]
    }
  ]
}
