{
  "targets": [
    {
      "target_name": "transcript_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/transcript/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/transcript/build"],
      "defines": ["NODE_GYP_MODULE_NAME=transcript_shadow"]
    }
  ]
}
