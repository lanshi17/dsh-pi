{
  "targets": [
    {
      "target_name": "find_request_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/find-request/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/find-request/build"],
      "defines": ["NODE_GYP_MODULE_NAME=find_request_shadow"]
    }
  ]
}
