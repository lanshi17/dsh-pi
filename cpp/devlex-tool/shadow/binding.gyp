{
  "targets": [
    {
      "target_name": "devlex_tool_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/devlex-tool/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/devlex-tool/build"],
      "defines": ["NODE_GYP_MODULE_NAME=devlex_tool_shadow"]
    }
  ]
}
