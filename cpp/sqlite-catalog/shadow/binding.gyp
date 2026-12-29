{
  "targets": [
    {
      "target_name": "sqlite_catalog_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/sqlite-catalog/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/sqlite-catalog/build"],
      "defines": ["NODE_GYP_MODULE_NAME=sqlite_catalog_shadow"]
    }
  ]
}
