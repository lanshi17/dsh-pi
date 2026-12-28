{
  "targets": [
    {
      "target_name": "automation_time_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/automation-time/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/automation-time/build"],
      "defines": ["NODE_GYP_MODULE_NAME=automation_time_shadow"]
    }
  ]
}
