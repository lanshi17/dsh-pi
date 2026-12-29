{
  "targets": [
    {
      "target_name": "i18n_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/i18n/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/i18n/build"],
      "defines": ["NODE_GYP_MODULE_NAME=i18n_shadow"]
    }
  ]
}
