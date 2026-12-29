{
  "targets": [
    {
      "target_name": "profile_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/profile/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/profile/build"],
      "defines": ["NODE_GYP_MODULE_NAME=profile_shadow"]
    }
  ]
}
