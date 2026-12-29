{
  "targets": [
    {
      "target_name": "dap_tool_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/dap-tool/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/dap-tool/build"],
      "defines": ["NODE_GYP_MODULE_NAME=dap_tool_shadow"]
    }
  ]
}
