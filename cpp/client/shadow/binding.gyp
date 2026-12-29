{
  "targets": [
    {
      "target_name": "client_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/client/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/client/build"],
      "defines": ["NODE_GYP_MODULE_NAME=client_shadow"]
    }
  ]
}
