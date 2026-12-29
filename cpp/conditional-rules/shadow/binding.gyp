{
  "targets": [
    {
      "target_name": "conditional_rules_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/conditional-rules/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/conditional-rules/build"],
      "defines": ["NODE_GYP_MODULE_NAME=conditional_rules_shadow"]
    }
  ]
}
