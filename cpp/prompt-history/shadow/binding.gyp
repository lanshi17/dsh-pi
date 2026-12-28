{
  "targets": [
    {
      "target_name": "prompt_history_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/prompt-history/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/prompt-history/build"],
      "defines": ["NODE_GYP_MODULE_NAME=prompt_history_shadow"]
    }
  ]
}
