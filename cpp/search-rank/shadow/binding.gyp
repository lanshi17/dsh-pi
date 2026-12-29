{
  "targets": [
    {
      "target_name": "search_rank_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/search-rank/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/search-rank/build"],
      "defines": ["NODE_GYP_MODULE_NAME=search_rank_shadow"]
    }
  ]
}
