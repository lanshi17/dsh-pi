{
  "targets": [
    {
      "target_name": "service_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/service/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/service/build"],
      "defines": ["NODE_GYP_MODULE_NAME=service_shadow"]
    }
  ]
}
