{
  "targets": [
    {
      "target_name": "attachment_uri_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/attachment-uri/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/attachment-uri/build"],
      "defines": ["NODE_GYP_MODULE_NAME=attachment_uri_shadow"]
    }
  ]
}
