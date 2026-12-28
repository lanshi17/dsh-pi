{
  "targets": [
    {
      "target_name": "provider_options_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/provider-options/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/provider-options/build"],
      "defines": ["NODE_GYP_MODULE_NAME=provider_options_shadow"]
    }
  ]
}
