{
  "targets": [
    {
      "target_name": "web_search_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/web-search/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/web-search/build"],
      "defines": ["NODE_GYP_MODULE_NAME=web_search_shadow"]
    }
  ]
}
