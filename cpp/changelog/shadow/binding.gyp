{
  "targets": [
    {
      "target_name": "changelog_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/changelog/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/changelog/build"],
      "defines": ["NODE_GYP_MODULE_NAME=changelog_shadow"]
    }
  ]
}
