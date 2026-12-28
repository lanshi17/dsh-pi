{
  "targets": [
    {
      "target_name": "provider_wizard_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/provider-wizard/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/provider-wizard/build"],
      "defines": ["NODE_GYP_MODULE_NAME=provider_wizard_shadow"]
    }
  ]
}
