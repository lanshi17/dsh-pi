{
  "targets": [
    {
      "target_name": "cost_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/cost/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/cost/build"],
      "defines": ["NODE_GYP_MODULE_NAME=cost_shadow"]
    }
  ]
}
