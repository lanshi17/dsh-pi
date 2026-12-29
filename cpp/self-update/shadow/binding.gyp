{
  "targets": [
    {
      "target_name": "self_update_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/self-update/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/self-update/build"],
      "defines": ["NODE_GYP_MODULE_NAME=self_update_shadow"]
    }
  ]
}
