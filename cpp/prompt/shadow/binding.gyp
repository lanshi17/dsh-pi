{
  "targets": [
    {
      "target_name": "prompt_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/prompt/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/prompt/build"],
      "defines": ["NODE_GYP_MODULE_NAME=prompt_shadow"]
    }
  ]
}
