{
  "targets": [
    {
      "target_name": "usage_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/usage/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/usage/build"],
      "defines": ["NODE_GYP_MODULE_NAME=usage_shadow"]
    }
  ]
}
