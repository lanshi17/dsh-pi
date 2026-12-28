{
  "targets": [
    {
      "target_name": "browser_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/browser/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/browser/build"],
      "defines": ["NODE_GYP_MODULE_NAME=browser_shadow"]
    }
  ]
}
