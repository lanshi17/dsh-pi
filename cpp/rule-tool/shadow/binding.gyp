{
  "targets": [
    {
      "target_name": "tool_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/rule-tool/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/rule-tool/build"],
      "defines": ["NODE_GYP_MODULE_NAME=tool_shadow"]
    }
  ]
}
