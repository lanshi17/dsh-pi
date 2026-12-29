{
  "targets": [
    {
      "target_name": "paste_attachments_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/paste-attachments/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/paste-attachments/build"],
      "defines": ["NODE_GYP_MODULE_NAME=paste_attachments_shadow"]
    }
  ]
}
