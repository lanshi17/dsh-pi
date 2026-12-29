{
  "targets": [
    {
      "target_name": "lsp_tool_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/lsp-tool/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/lsp-tool/build"],
      "defines": ["NODE_GYP_MODULE_NAME=lsp_tool_shadow"]
    }
  ]
}
