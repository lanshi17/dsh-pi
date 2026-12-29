{
  "targets": [
    {
      "target_name": "local_data_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/local-data/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/local-data/build"],
      "defines": ["NODE_GYP_MODULE_NAME=local_data_shadow"]
    }
  ]
}
