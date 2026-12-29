{
  "targets": [
    {
      "target_name": "data_history_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/data-history/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/data-history/build"],
      "defines": ["NODE_GYP_MODULE_NAME=data_history_shadow"]
    }
  ]
}
