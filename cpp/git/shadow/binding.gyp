{
  "targets": [
    {
      "target_name": "git_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/git/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/git/build"],
      "defines": ["NODE_GYP_MODULE_NAME=git_shadow"]
    }
  ]
}
