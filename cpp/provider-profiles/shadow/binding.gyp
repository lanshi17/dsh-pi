{
  "targets": [
    {
      "target_name": "provider_profiles_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/provider-profiles/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/provider-profiles/build"],
      "defines": ["NODE_GYP_MODULE_NAME=provider_profiles_shadow"]
    }
  ]
}
