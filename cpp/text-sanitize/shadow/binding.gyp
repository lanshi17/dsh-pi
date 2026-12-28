{
  "targets": [
    {
      "target_name": "text_sanitize_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/text-sanitize/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/text-sanitize/build"],
      "defines": ["NODE_GYP_MODULE_NAME=text_sanitize_shadow"]
    }
  ]
}
