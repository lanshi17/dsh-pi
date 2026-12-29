{
  "targets": [
    {
      "target_name": "memory_store_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/memory-store/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/memory-store/build"],
      "defines": ["NODE_GYP_MODULE_NAME=memory_store_shadow"]
    }
  ]
}
