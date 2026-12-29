{
  "targets": [
    {
      "target_name": "invariant_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/invariant/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/invariant/build"],
      "defines": ["NODE_GYP_MODULE_NAME=invariant_shadow"]
    }
  ]
}
