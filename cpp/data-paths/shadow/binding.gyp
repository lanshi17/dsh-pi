{
  "targets": [
    {
      "target_name": "data_paths_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/data-paths/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/data-paths/build"],
      "defines": ["NODE_GYP_MODULE_NAME=data_paths_shadow"]
    }
  ]
}
