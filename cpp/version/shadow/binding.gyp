{
  "targets": [
    {
      "target_name": "version_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/version/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/version/build"],
      "defines": ["NODE_GYP_MODULE_NAME=version_shadow"]
    }
  ]
}
