{
  "targets": [
    {
      "target_name": "trust_store_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/trust-store/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/trust-store/build"],
      "defines": ["NODE_GYP_MODULE_NAME=trust_store_shadow"]
    }
  ]
}
