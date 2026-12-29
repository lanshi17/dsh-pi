{
  "targets": [
    {
      "target_name": "rule_text_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/rule-text/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/rule-text/build"],
      "defines": ["NODE_GYP_MODULE_NAME=rule_text_shadow"]
    }
  ]
}
