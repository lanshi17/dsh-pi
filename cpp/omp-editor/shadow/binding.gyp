{
  "targets": [
    {
      "target_name": "editor_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/omp-editor/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/omp-editor/build"],
      "defines": ["NODE_GYP_MODULE_NAME=editor_shadow"]
    }
  ]
}
