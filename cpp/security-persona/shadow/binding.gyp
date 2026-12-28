{
  "targets": [
    {
      "target_name": "persona_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/security-persona/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/security-persona/build"],
      "defines": ["NODE_GYP_MODULE_NAME=persona_shadow"]
    }
  ]
}
