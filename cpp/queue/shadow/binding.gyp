{
  "targets": [
    {
      "target_name": "queue_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/queue/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/queue/build"],
      "defines": ["NODE_GYP_MODULE_NAME=queue_shadow"]
    }
  ]
}
