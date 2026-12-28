{
  "targets": [
    {
      "target_name": "database_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/runtime-database/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/runtime-database/build"],
      "defines": ["NODE_GYP_MODULE_NAME=database_shadow"]
    }
  ]
}
