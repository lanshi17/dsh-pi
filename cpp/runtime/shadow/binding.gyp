{
  "targets": [
    {
      "target_name": "runtime_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/runtime/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/runtime/build"],
      "defines": ["NODE_GYP_MODULE_NAME=runtime_shadow"]
    }
  ]
}
