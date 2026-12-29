{
  "targets": [
    {
      "target_name": "compat_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/compat/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/compat/build"],
      "defines": ["NODE_GYP_MODULE_NAME=compat_shadow"]
    }
  ]
}
