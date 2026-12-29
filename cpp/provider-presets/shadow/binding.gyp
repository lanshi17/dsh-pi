{
  "targets": [
    {
      "target_name": "provider_presets_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/provider-presets/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/provider-presets/build"],
      "defines": ["NODE_GYP_MODULE_NAME=provider_presets_shadow"]
    }
  ]
}
