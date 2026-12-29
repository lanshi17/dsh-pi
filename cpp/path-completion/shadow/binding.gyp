{
  "targets": [
    {
      "target_name": "path_completion_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/path-completion/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/path-completion/build"],
      "defines": ["NODE_GYP_MODULE_NAME=path_completion_shadow"]
    }
  ]
}
