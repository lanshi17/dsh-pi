{
  "targets": [
    {
      "target_name": "secrets_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/secrets/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/secrets/build"],
      "defines": ["NODE_GYP_MODULE_NAME=secrets_shadow"]
    }
  ]
}
