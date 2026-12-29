{
  "targets": [
    {
      "target_name": "shell_secrets_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/shell-secrets/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/shell-secrets/build"],
      "defines": ["NODE_GYP_MODULE_NAME=shell_secrets_shadow"]
    }
  ]
}
