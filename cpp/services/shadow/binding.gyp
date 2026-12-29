{
  "targets": [
    {
      "target_name": "services_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/services/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/services/build"],
      "defines": ["NODE_GYP_MODULE_NAME=services_shadow"]
    }
  ]
}
