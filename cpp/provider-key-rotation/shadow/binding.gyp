{
  "targets": [
    {
      "target_name": "provider_key_rotation_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/provider-key-rotation/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/provider-key-rotation/build"],
      "defines": ["NODE_GYP_MODULE_NAME=provider_key_rotation_shadow"]
    }
  ]
}
