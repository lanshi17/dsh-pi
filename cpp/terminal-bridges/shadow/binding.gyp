{
  "targets": [
    {
      "target_name": "terminal_bridges_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/terminal-bridges/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/terminal-bridges/build"],
      "defines": ["NODE_GYP_MODULE_NAME=terminal_bridges_shadow"]
    }
  ]
}
