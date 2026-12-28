{
  "targets": [
    {
      "target_name": "side_question_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/side-question/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/side-question/build"],
      "defines": ["NODE_GYP_MODULE_NAME=side_question_shadow"]
    }
  ]
}
