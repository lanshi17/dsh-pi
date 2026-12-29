{
  "targets": [
    {
      "target_name": "responses_usage_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/responses-usage/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/responses-usage/build"],
      "defines": ["NODE_GYP_MODULE_NAME=responses_usage_shadow"]
    }
  ]
}
