{
  "targets": [
    {
      "target_name": "provider_view_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/provider-view/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/provider-view/build"],
      "defines": ["NODE_GYP_MODULE_NAME=provider_view_shadow"]
    }
  ]
}
