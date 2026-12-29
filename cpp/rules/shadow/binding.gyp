{
  "targets": [
    {
      "target_name": "rules_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/rules/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/rules/build"],
      "defines": ["NODE_GYP_MODULE_NAME=rules_shadow"]
    }
  ]
}
