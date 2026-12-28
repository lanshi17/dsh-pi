{
  "targets": [
    {
      "target_name": "process_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/process/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/process/build"],
      "defines": ["NODE_GYP_MODULE_NAME=process_shadow"]
    }
  ]
}
