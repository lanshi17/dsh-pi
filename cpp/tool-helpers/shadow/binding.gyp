{
  "targets": [
    {
      "target_name": "tool_helpers_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/tool-helpers/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/tool-helpers/build"],
      "defines": ["NODE_GYP_MODULE_NAME=tool_helpers_shadow"]
    }
  ]
}
