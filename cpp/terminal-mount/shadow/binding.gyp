{
  "targets": [
    {
      "target_name": "mount_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/terminal-mount/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/terminal-mount/build"],
      "defines": ["NODE_GYP_MODULE_NAME=mount_shadow"]
    }
  ]
}
