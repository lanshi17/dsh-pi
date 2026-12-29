{
  "targets": [
    {
      "target_name": "config_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/shared-config/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/shared-config/build"],
      "defines": ["NODE_GYP_MODULE_NAME=config_shadow"]
    }
  ]
}
