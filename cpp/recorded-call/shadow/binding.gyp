{
  "targets": [
    {
      "target_name": "recorded_call_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/recorded-call/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/recorded-call/build"],
      "defines": ["NODE_GYP_MODULE_NAME=recorded_call_shadow"]
    }
  ]
}
