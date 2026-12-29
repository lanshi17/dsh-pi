{
  "targets": [
    {
      "target_name": "data_center_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/data-center/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/data-center/build"],
      "defines": ["NODE_GYP_MODULE_NAME=data_center_shadow"]
    }
  ]
}
