{
  "targets": [
    {
      "target_name": "todo_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/todo/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/todo/build"],
      "defines": ["NODE_GYP_MODULE_NAME=todo_shadow"]
    }
  ]
}
