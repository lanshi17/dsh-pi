{
  "targets": [
    {
      "target_name": "verify_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/upstream-verify/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/upstream-verify/build"],
      "defines": ["NODE_GYP_MODULE_NAME=verify_shadow"]
    }
  ]
}
