{
  "targets": [
    {
      "target_name": "host_views_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/host-views/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/host-views/build"],
      "defines": ["NODE_GYP_MODULE_NAME=host_views_shadow"]
    }
  ]
}
