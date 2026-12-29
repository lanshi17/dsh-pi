{
  "targets": [
    {
      "target_name": "market_search_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/market-search/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/market-search/build"],
      "defines": ["NODE_GYP_MODULE_NAME=market_search_shadow"]
    }
  ]
}
