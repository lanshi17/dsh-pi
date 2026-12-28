{
  "targets": [
    {
      "target_name": "judge_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/judge/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/judge/build"],
      "defines": ["NODE_GYP_MODULE_NAME=judge_shadow"]
    }
  ]
}
