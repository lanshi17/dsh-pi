{
  "targets": [
    {
      "target_name": "provider_command_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/provider-command/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/provider-command/build"],
      "defines": ["NODE_GYP_MODULE_NAME=provider_command_shadow"]
    }
  ]
}
