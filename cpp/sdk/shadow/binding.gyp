{
  "targets": [
    {
      "target_name": "sdk_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/sdk/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/sdk/build"],
      "defines": ["NODE_GYP_MODULE_NAME=sdk_shadow"]
    }
  ]
}
