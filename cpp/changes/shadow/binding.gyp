{
  "targets": [
    {
      "target_name": "changes_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/changes/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/changes/build"],
      "defines": ["NODE_GYP_MODULE_NAME=changes_shadow"]
    }
  ]
}
