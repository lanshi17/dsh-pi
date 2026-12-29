{
  "targets": [
    {
      "target_name": "exit_confirm_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/exit-confirm/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/exit-confirm/build"],
      "defines": ["NODE_GYP_MODULE_NAME=exit_confirm_shadow"]
    }
  ]
}
