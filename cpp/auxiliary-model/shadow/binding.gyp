{
  "targets": [
    {
      "target_name": "auxiliary_model_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/auxiliary-model/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/auxiliary-model/build"],
      "defines": ["NODE_GYP_MODULE_NAME=auxiliary_model_shadow"]
    }
  ]
}
