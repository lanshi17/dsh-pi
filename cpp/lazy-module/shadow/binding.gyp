{
  "targets": [
    {
      "target_name": "lazy_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/lazy-module/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/lazy-module/build"],
      "defines": ["NODE_GYP_MODULE_NAME=lazy_shadow"]
    }
  ]
}
