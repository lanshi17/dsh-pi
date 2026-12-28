{
  "targets": [
    {
      "target_name": "primitives_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/omp-primitives/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/omp-primitives/build"],
      "defines": ["NODE_GYP_MODULE_NAME=primitives_shadow"]
    }
  ]
}
