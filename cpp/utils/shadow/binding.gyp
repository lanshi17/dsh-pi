{
  "targets": [
    {
      "target_name": "utils_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/utils/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/utils/build"],
      "defines": ["NODE_GYP_MODULE_NAME=utils_shadow"]
    }
  ]
}
