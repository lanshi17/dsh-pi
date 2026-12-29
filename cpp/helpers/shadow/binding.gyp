{
  "targets": [
    {
      "target_name": "helpers_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/helpers/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/helpers/build"],
      "defines": ["NODE_GYP_MODULE_NAME=helpers_shadow"]
    }
  ]
}
