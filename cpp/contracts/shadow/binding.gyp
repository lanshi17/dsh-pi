{
  "targets": [
    {
      "target_name": "contracts_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/contracts/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/contracts/build"],
      "defines": ["NODE_GYP_MODULE_NAME=contracts_shadow"]
    }
  ]
}
