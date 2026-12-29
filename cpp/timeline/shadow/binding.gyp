{
  "targets": [
    {
      "target_name": "timeline_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/timeline/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/timeline/build"],
      "defines": ["NODE_GYP_MODULE_NAME=timeline_shadow"]
    }
  ]
}
