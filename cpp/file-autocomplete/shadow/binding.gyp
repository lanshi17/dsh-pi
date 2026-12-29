{
  "targets": [
    {
      "target_name": "file_autocomplete_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/file-autocomplete/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/file-autocomplete/build"],
      "defines": ["NODE_GYP_MODULE_NAME=file_autocomplete_shadow"]
    }
  ]
}
