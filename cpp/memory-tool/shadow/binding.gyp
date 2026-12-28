{
  "targets": [
    {
      "target_name": "memory_tool_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/memory-tool/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/memory-tool/build"],
      "defines": ["NODE_GYP_MODULE_NAME=memory_tool_shadow"]
    }
  ]
}
