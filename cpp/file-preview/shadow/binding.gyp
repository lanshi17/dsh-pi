{
  "targets": [
    {
      "target_name": "file_preview_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/file-preview/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/file-preview/build"],
      "defines": ["NODE_GYP_MODULE_NAME=file_preview_shadow"]
    }
  ]
}
