{
  "targets": [
    {
      "target_name": "attachment_editor_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/attachment-editor/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/attachment-editor/build"],
      "defines": ["NODE_GYP_MODULE_NAME=attachment_editor_shadow"]
    }
  ]
}
