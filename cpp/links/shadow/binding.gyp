{
  "targets": [
    {
      "target_name": "links_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/links/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/links/build"],
      "defines": ["NODE_GYP_MODULE_NAME=links_shadow"]
    }
  ]
}
