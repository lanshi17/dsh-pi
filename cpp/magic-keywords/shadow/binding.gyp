{
  "targets": [
    {
      "target_name": "magic_keywords_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/magic-keywords/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/magic-keywords/build"],
      "defines": ["NODE_GYP_MODULE_NAME=magic_keywords_shadow"]
    }
  ]
}
