{
  "targets": [
    {
      "target_name": "blobs_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/blobs/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/blobs/build"],
      "defines": ["NODE_GYP_MODULE_NAME=blobs_shadow"]
    }
  ]
}
