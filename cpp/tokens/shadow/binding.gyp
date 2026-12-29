{
  "targets": [
    {
      "target_name": "tokens_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/tokens/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/tokens/build"],
      "defines": ["NODE_GYP_MODULE_NAME=tokens_shadow"]
    }
  ]
}
