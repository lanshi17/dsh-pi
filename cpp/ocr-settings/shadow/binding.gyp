{
  "targets": [
    {
      "target_name": "ocr_settings_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/ocr-settings/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/ocr-settings/build"],
      "defines": ["NODE_GYP_MODULE_NAME=ocr_settings_shadow"]
    }
  ]
}
