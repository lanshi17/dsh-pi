{
  "targets": [
    {
      "target_name": "agent_start_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/agent-start/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/agent-start/build"],
      "defines": ["NODE_GYP_MODULE_NAME=agent_start_shadow"]
    }
  ]
}
