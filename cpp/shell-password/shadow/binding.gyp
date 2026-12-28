{
  "targets": [
    {
      "target_name": "shell_password_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/shell-password/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/shell-password/build"],
      "defines": ["NODE_GYP_MODULE_NAME=shell_password_shadow"]
    }
  ]
}
