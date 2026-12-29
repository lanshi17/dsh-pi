{
  "targets": [
    {
      "target_name": "browser_tool_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/browser-tool/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/browser-tool/build"],
      "defines": ["NODE_GYP_MODULE_NAME=browser_tool_shadow"]
    }
  ]
}
