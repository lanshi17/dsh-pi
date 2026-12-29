{
  "targets": [
    {
      "target_name": "dap_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/dap/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/dap/build"],
      "defines": ["NODE_GYP_MODULE_NAME=dap_shadow"]
    }
  ]
}
