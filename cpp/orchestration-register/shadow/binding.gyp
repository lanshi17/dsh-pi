{
  "targets": [
    {
      "target_name": "index_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/orchestration-register/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/orchestration-register/build"],
      "defines": ["NODE_GYP_MODULE_NAME=index_shadow"]
    }
  ]
}
