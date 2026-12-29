{
  "targets": [
    {
      "target_name": "verify_copy_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/verify-copy/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/verify-copy/build"],
      "defines": ["NODE_GYP_MODULE_NAME=verify_copy_shadow"]
    }
  ]
}
