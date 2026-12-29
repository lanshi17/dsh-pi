{
  "targets": [
    {
      "target_name": "registry_state_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/registry-state/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/registry-state/build"],
      "defines": ["NODE_GYP_MODULE_NAME=registry_state_shadow"]
    }
  ]
}
