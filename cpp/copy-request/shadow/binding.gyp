{
  "targets": [
    {
      "target_name": "copy_request_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/copy-request/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/copy-request/build"],
      "defines": ["NODE_GYP_MODULE_NAME=copy_request_shadow"]
    }
  ]
}
