{
  "targets": [
    {
      "target_name": "commit_edits_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/commit-edits/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/commit-edits/build"],
      "defines": ["NODE_GYP_MODULE_NAME=commit_edits_shadow"]
    }
  ]
}
