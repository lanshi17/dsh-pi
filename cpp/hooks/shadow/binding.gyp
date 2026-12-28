{
  "targets": [
    {
      "target_name": "hooks_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/hooks/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/hooks/build"],
      "defines": ["NODE_GYP_MODULE_NAME=hooks_shadow"]
    }
  ]
}
