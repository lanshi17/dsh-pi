{
  "targets": [
    {
      "target_name": "plan_mode_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/plan-mode/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/plan-mode/build"],
      "defines": ["NODE_GYP_MODULE_NAME=plan_mode_shadow"]
    }
  ]
}
