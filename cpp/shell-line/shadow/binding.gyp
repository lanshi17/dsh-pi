{
  "targets": [
    {
      "target_name": "shell_line_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/shell-line/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/shell-line/build"],
      "defines": ["NODE_GYP_MODULE_NAME=shell_line_shadow"]
    }
  ]
}
