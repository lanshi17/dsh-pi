{
  "targets": [
    {
      "target_name": "model_options_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/model-options/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/model-options/build"],
      "defines": ["NODE_GYP_MODULE_NAME=model_options_shadow"]
    }
  ]
}
