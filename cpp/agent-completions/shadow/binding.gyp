{
  "targets": [
    {
      "target_name": "agent_completions_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/agent-completions/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/agent-completions/build"],
      "defines": ["NODE_GYP_MODULE_NAME=agent_completions_shadow"]
    }
  ]
}
