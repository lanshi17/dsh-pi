{
  "targets": [
    {
      "target_name": "provider_catalog_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/provider-catalog/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/provider-catalog/build"],
      "defines": ["NODE_GYP_MODULE_NAME=provider_catalog_shadow"]
    }
  ]
}
