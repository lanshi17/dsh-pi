{
  "targets": [
    {
      "target_name": "package_files_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/package-files/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/package-files/build"],
      "defines": ["NODE_GYP_MODULE_NAME=package_files_shadow"]
    }
  ]
}
