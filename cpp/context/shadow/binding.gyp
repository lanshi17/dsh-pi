{
  "targets": [
    {
      "target_name": "context_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/context/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/context/build"],
      "defines": ["NODE_GYP_MODULE_NAME=context_shadow"]
    }
  ]
}
