{
  "targets": [
    {
      "target_name": "search_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/search/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/search/build"],
      "defines": ["NODE_GYP_MODULE_NAME=search_shadow"]
    }
  ]
}
