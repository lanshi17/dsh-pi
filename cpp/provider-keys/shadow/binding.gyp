{
  "targets": [
    {
      "target_name": "provider_keys_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/provider-keys/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/provider-keys/build"],
      "defines": ["NODE_GYP_MODULE_NAME=provider_keys_shadow"]
    }
  ]
}
