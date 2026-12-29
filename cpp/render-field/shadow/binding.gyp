{
  "targets": [
    {
      "target_name": "render_field_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/render-field/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/render-field/build"],
      "defines": ["NODE_GYP_MODULE_NAME=render_field_shadow"]
    }
  ]
}
