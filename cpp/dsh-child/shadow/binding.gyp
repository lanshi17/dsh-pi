{
  "targets": [
    {
      "target_name": "dsh_child_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/dsh-child/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/dsh-child/build"],
      "defines": ["NODE_GYP_MODULE_NAME=dsh_child_shadow"]
    }
  ]
}
