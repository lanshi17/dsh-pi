{
  "targets": [
    {
      "target_name": "pins_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/pins/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/pins/build"],
      "defines": ["NODE_GYP_MODULE_NAME=pins_shadow"]
    }
  ]
}
