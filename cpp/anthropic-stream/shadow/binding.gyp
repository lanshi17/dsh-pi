{
  "targets": [
    {
      "target_name": "stream_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/anthropic-stream/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/anthropic-stream/build"],
      "defines": ["NODE_GYP_MODULE_NAME=stream_shadow"]
    }
  ]
}
