{
  "targets": [
    {
      "target_name": "client_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/responses-register/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/responses-register/build"],
      "defines": ["NODE_GYP_MODULE_NAME=client_shadow"]
    }
  ]
}
