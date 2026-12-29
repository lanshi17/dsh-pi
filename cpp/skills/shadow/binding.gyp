{
  "targets": [
    {
      "target_name": "skills_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/skills/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/skills/build"],
      "defines": ["NODE_GYP_MODULE_NAME=skills_shadow"]
    }
  ]
}
