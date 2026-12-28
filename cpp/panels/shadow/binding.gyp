{
  "targets": [
    {
      "target_name": "panels_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/panels/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/panels/build"],
      "defines": ["NODE_GYP_MODULE_NAME=panels_shadow"]
    }
  ]
}
