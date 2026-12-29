{
  "targets": [
    {
      "target_name": "lsp_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/lsp/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/lsp/build"],
      "defines": ["NODE_GYP_MODULE_NAME=lsp_shadow"]
    }
  ]
}
