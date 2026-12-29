{
  "targets": [
    {
      "target_name": "retry_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/retry/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/retry/build"],
      "defines": ["NODE_GYP_MODULE_NAME=retry_shadow"]
    }
  ]
}
