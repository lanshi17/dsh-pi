{
  "targets": [
    {
      "target_name": "images_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/images/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/images/build"],
      "defines": ["NODE_GYP_MODULE_NAME=images_shadow"]
    }
  ]
}
