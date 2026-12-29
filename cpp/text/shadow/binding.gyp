{
  "targets": [
    {
      "target_name": "text_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/text/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/text/build"],
      "defines": ["NODE_GYP_MODULE_NAME=text_shadow"]
    }
  ]
}
