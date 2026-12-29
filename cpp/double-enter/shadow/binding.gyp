{
  "targets": [
    {
      "target_name": "double_enter_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/double-enter/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/double-enter/build"],
      "defines": ["NODE_GYP_MODULE_NAME=double_enter_shadow"]
    }
  ]
}
