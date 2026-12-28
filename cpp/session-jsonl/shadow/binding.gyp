{
  "targets": [
    {
      "target_name": "session_jsonl_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/session-jsonl/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/session-jsonl/build"],
      "defines": ["NODE_GYP_MODULE_NAME=session_jsonl_shadow"]
    }
  ]
}
