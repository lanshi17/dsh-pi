{
  "targets": [
    {
      "target_name": "sqlite_credentials_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/sqlite-credentials/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/sqlite-credentials/build"],
      "defines": ["NODE_GYP_MODULE_NAME=sqlite_credentials_shadow"]
    }
  ]
}
