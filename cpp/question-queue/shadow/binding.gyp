{
  "targets": [
    {
      "target_name": "questions_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/question-queue/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/question-queue/build"],
      "defines": ["NODE_GYP_MODULE_NAME=questions_shadow"]
    }
  ]
}
