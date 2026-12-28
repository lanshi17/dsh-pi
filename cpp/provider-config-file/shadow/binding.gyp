{
  "targets": [
    {
      "target_name": "provider_config_file_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/provider-config-file/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/provider-config-file/build"],
      "defines": ["NODE_GYP_MODULE_NAME=provider_config_file_shadow"]
    }
  ]
}
