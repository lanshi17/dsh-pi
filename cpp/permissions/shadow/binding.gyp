{
  "targets": [
    {
      "target_name": "permissions_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/permissions/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/permissions/build"],
      "defines": ["NODE_GYP_MODULE_NAME=permissions_shadow"]
    }
  ]
}
