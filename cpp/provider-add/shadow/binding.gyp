{
  "targets": [
    {
      "target_name": "provider_add_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/provider-add/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/provider-add/build"],
      "defines": ["NODE_GYP_MODULE_NAME=provider_add_shadow"]
    }
  ]
}
