{
  "targets": [
    {
      "target_name": "session_secrets_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/runtime-session-secrets/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/runtime-session-secrets/build"],
      "defines": ["NODE_GYP_MODULE_NAME=session_secrets_shadow"]
    }
  ]
}
