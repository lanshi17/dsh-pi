{
  "targets": [
    {
      "target_name": "model_catalog_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/model-catalog/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/model-catalog/build"],
      "defines": ["NODE_GYP_MODULE_NAME=model_catalog_shadow"]
    }
  ]
}
