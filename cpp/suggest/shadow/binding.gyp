{
  "targets": [
    {
      "target_name": "suggest_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/suggest/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/suggest/build"],
      "defines": ["NODE_GYP_MODULE_NAME=suggest_shadow"]
    }
  ]
}
