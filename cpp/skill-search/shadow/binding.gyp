{
  "targets": [
    {
      "target_name": "skill_search_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/skill-search/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/skill-search/build"],
      "defines": ["NODE_GYP_MODULE_NAME=skill_search_shadow"]
    }
  ]
}
