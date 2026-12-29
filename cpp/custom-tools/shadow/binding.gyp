{
  "targets": [
    {
      "target_name": "custom_tools_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/custom-tools/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/custom-tools/build"],
      "defines": ["NODE_GYP_MODULE_NAME=custom_tools_shadow"]
    }
  ]
}
