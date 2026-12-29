{
  "targets": [
    {
      "target_name": "typesafe_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/typesafe/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/typesafe/build"],
      "defines": ["NODE_GYP_MODULE_NAME=typesafe_shadow"]
    }
  ]
}
