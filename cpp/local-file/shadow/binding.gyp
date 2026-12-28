{
  "targets": [
    {
      "target_name": "local_file_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/local-file/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/local-file/build"],
      "defines": ["NODE_GYP_MODULE_NAME=local_file_shadow"]
    }
  ]
}
