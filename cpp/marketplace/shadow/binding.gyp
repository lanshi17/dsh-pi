{
  "targets": [
    {
      "target_name": "marketplace_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/marketplace/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/marketplace/build"],
      "defines": ["NODE_GYP_MODULE_NAME=marketplace_shadow"]
    }
  ]
}
