{
  "targets": [
    {
      "target_name": "builtin_plugins_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/builtin-plugins/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/builtin-plugins/build"],
      "defines": ["NODE_GYP_MODULE_NAME=builtin_plugins_shadow"]
    }
  ]
}
