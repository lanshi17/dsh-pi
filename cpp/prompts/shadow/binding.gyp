{
  "targets": [
    {
      "target_name": "prompts_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/prompts/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/prompts/build"],
      "defines": ["NODE_GYP_MODULE_NAME=prompts_shadow"]
    }
  ]
}
