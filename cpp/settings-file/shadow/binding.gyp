{
  "targets": [
    {
      "target_name": "settings_file_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/settings-file/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/settings-file/build"],
      "defines": ["NODE_GYP_MODULE_NAME=settings_file_shadow"]
    }
  ]
}
