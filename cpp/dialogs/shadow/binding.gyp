{
  "targets": [
    {
      "target_name": "dialogs_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/dialogs/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/dialogs/build"],
      "defines": ["NODE_GYP_MODULE_NAME=dialogs_shadow"]
    }
  ]
}
