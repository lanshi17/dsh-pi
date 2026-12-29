{
  "targets": [
    {
      "target_name": "image_store_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/image-store/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/image-store/build"],
      "defines": ["NODE_GYP_MODULE_NAME=image_store_shadow"]
    }
  ]
}
