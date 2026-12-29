{
  "targets": [
    {
      "target_name": "provider_key_attempt_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/provider-key-attempt/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/provider-key-attempt/build"],
      "defines": ["NODE_GYP_MODULE_NAME=provider_key_attempt_shadow"]
    }
  ]
}
