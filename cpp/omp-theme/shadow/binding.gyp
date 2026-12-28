{
  "targets": [
    {
      "target_name": "theme_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/omp-theme/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/omp-theme/build"],
      "defines": ["NODE_GYP_MODULE_NAME=theme_shadow"]
    }
  ]
}
