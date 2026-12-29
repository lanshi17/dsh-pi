{
  "targets": [
    {
      "target_name": "dsh_plugin_market_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/dsh-plugin-market/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/dsh-plugin-market/build"],
      "defines": ["NODE_GYP_MODULE_NAME=dsh_plugin_market_shadow"]
    }
  ]
}
