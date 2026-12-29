{
  "targets": [
    {
      "target_name": "ocr_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/ocr-provider/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/ocr-provider/build"],
      "defines": ["NODE_GYP_MODULE_NAME=ocr_shadow"]
    }
  ]
}
