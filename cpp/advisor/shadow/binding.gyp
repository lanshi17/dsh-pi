{
  "targets": [
    {
      "target_name": "advisor_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/advisor/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/advisor/build"],
      "defines": ["NODE_GYP_MODULE_NAME=advisor_shadow"]
    }
  ]
}
