{
  "targets": [
    {
      "target_name": "team_account_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/team-account/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/team-account/build"],
      "defines": ["NODE_GYP_MODULE_NAME=team_account_shadow"]
    }
  ]
}
