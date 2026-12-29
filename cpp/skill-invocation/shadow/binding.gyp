{
  "targets": [
    {
      "target_name": "skill_invocation_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/skill-invocation/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/skill-invocation/build"],
      "defines": ["NODE_GYP_MODULE_NAME=skill_invocation_shadow"]
    }
  ]
}
