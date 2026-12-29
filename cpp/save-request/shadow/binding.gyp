{
  "targets": [
    {
      "target_name": "save_request_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/save-request/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/save-request/build"],
      "defines": ["NODE_GYP_MODULE_NAME=save_request_shadow"]
    }
  ]
}
