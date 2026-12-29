{
  "targets": [
    {
      "target_name": "xml_tool_output_shadow",
      "sources": ["addon.cc"],
      "libraries": ["-L/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/xml-tool-output/build", "-lcppan_shadow", "-Wl,-rpath,/mnt/data/Projects/OpenSource/Admin/dsh-pi/cpp/xml-tool-output/build"],
      "defines": ["NODE_GYP_MODULE_NAME=xml_tool_output_shadow"]
    }
  ]
}
