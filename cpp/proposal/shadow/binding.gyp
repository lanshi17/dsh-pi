{
  "targets": [
    {
      "target_name": "proposal_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/proposal/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/proposal/build"],
      "defines": ["NODE_GYP_MODULE_NAME=proposal_shadow"]
    }
  ]
}
