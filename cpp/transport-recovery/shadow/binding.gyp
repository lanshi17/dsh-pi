{
  "targets": [
    {
      "target_name": "transport_recovery_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/transport-recovery/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/transport-recovery/build"],
      "defines": ["NODE_GYP_MODULE_NAME=transport_recovery_shadow"]
    }
  ]
}
