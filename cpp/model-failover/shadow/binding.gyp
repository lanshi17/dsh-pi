{
  "targets": [
    {
      "target_name": "model_failover_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/model-failover/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/model-failover/build"],
      "defines": ["NODE_GYP_MODULE_NAME=model_failover_shadow"]
    }
  ]
}
