{
  "targets": [
    {
      "target_name": "prompt_prediction_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/prompt-prediction/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/prompt-prediction/build"],
      "defines": ["NODE_GYP_MODULE_NAME=prompt_prediction_shadow"]
    }
  ]
}
