{
  "targets": [
    {
      "target_name": "data_backups_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/data-backups/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/data-backups/build"],
      "defines": ["NODE_GYP_MODULE_NAME=data_backups_shadow"]
    }
  ]
}
