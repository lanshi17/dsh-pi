{
  "targets": [
    {
      "target_name": "collab_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/collab/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/collab/build"],
      "defines": ["NODE_GYP_MODULE_NAME=collab_shadow"]
    }
  ]
}
