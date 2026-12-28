{
  "targets": [
    {
      "target_name": "identity_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/identity/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/identity/build"],
      "defines": ["NODE_GYP_MODULE_NAME=identity_shadow"]
    }
  ]
}
