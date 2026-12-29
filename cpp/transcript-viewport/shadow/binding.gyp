{
  "targets": [
    {
      "target_name": "transcript_viewport_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/transcript-viewport/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/transcript-viewport/build"],
      "defines": ["NODE_GYP_MODULE_NAME=transcript_viewport_shadow"]
    }
  ]
}
