{
  "targets": [
    {
      "target_name": "input_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/input/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/input/build"],
      "defines": ["NODE_GYP_MODULE_NAME=input_shadow"]
    }
  ]
}
