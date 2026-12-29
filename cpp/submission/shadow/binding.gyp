{
  "targets": [
    {
      "target_name": "submission_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/submission/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/submission/build"],
      "defines": ["NODE_GYP_MODULE_NAME=submission_shadow"]
    }
  ]
}
