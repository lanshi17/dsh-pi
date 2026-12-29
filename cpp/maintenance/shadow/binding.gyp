{
  "targets": [
    {
      "target_name": "maintenance_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/maintenance/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/maintenance/build"],
      "defines": ["NODE_GYP_MODULE_NAME=maintenance_shadow"]
    }
  ]
}
