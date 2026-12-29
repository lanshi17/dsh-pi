{
  "targets": [
    {
      "target_name": "commit_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/commit/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/commit/build"],
      "defines": ["NODE_GYP_MODULE_NAME=commit_shadow"]
    }
  ]
}
