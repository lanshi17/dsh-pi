{
  "targets": [
    {
      "target_name": "skill_registry_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/skill-registry/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/skill-registry/build"],
      "defines": ["NODE_GYP_MODULE_NAME=skill_registry_shadow"]
    }
  ]
}
