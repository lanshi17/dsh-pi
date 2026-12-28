{
  "targets": [
    {
      "target_name": "jsonrpc_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/jsonrpc/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/jsonrpc/build"],
      "defines": ["NODE_GYP_MODULE_NAME=jsonrpc_shadow"]
    }
  ]
}
