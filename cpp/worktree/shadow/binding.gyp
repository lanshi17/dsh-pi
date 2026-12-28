{
  "targets": [
    {
      "target_name": "worktree_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/worktree/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/worktree/build"],
      "defines": ["NODE_GYP_MODULE_NAME=worktree_shadow"]
    }
  ]
}
