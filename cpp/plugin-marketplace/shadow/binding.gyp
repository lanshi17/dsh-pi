{
  "targets": [
    {
      "target_name": "plugin_marketplace_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/plugin-marketplace/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/plugin-marketplace/build"],
      "defines": ["NODE_GYP_MODULE_NAME=plugin_marketplace_shadow"]
    }
  ]
}
