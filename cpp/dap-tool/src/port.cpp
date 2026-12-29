// Port of src.tools.dap.dap-tool (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <initializer_list>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module dap_tool;
namespace dap_tool {
namespace {
using cppan::Json;
[[nodiscard]] Json opaque_function() { return Json::object({{"$opaque", Json::string("function")}}); }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] Json string_array(std::initializer_list<const char*> values) {
  Json::Array out;
  for (const char* value : values) out.emplace_back(Json::string(value));
  return Json::array(std::move(out));
}
[[nodiscard]] Json field(std::string_view description) {
  Json::Object out;
  out.emplace_back("type", Json::string("string"));
  out.emplace_back("description", Json::string(std::string(description)));
  return Json::object(std::move(out));
}
[[nodiscard]] Json integer_field(std::string_view description) {
  Json::Object out;
  out.emplace_back("type", Json::string("integer"));
  out.emplace_back("minimum", Json::real(1.0));
  out.emplace_back("description", Json::string(std::string(description)));
  return Json::object(std::move(out));
}
[[nodiscard]] Json definition() {
  Json::Object action;
  action.emplace_back("type", Json::string("string"));
  action.emplace_back("enum", string_array({"launch", "breakpoints", "continue", "next", "stepIn", "stepOut", "pause",
                                            "threads", "stack", "variables", "evaluate", "disconnect"}));
  action.emplace_back("description", Json::string("launch, breakpoints, continue, next, stepIn, stepOut, pause, threads, stack, variables, evaluate, disconnect"));
  Json::Object args_items;
  args_items.emplace_back("type", Json::string("string"));
  Json::Object args_field;
  args_field.emplace_back("type", Json::string("array"));
  args_field.emplace_back("items", Json::object(std::move(args_items)));
  args_field.emplace_back("description", Json::string("launch: program arguments."));
  Json::Object lines_items;
  lines_items.emplace_back("type", Json::string("integer"));
  lines_items.emplace_back("minimum", Json::real(1.0));
  Json::Object lines_field;
  lines_field.emplace_back("type", Json::string("array"));
  lines_field.emplace_back("items", Json::object(std::move(lines_items)));
  lines_field.emplace_back("description", Json::string("breakpoints: 1-based lines."));
  Json::Object properties;
  properties.emplace_back("action", Json::object(std::move(action)));
  properties.emplace_back("adapter", field("Adapter name from ~/.dsh-pi/dap.json; defaults to its \"default\"."));
  properties.emplace_back("program", field("launch: program to debug, relative to the workspace or absolute."));
  properties.emplace_back("args", Json::object(std::move(args_field)));
  properties.emplace_back("cwd", field("launch: working directory (defaults to the workspace)."));
  properties.emplace_back("file", field("breakpoints: file to set breakpoints in."));
  properties.emplace_back("lines", Json::object(std::move(lines_field)));
  properties.emplace_back("threadId", integer_field("Execution/inspection thread (default 1)."));
  properties.emplace_back("frameId", integer_field("variables/evaluate: stack frame id from action=stack."));
  properties.emplace_back("expression", field("evaluate: expression to evaluate."));
  Json::Object parameters;
  parameters.emplace_back("type", Json::string("object"));
  parameters.emplace_back("properties", Json::object(std::move(properties)));
  parameters.emplace_back("required", string_array({"action"}));
  Json::Object schema;
  schema.emplace_back("type", Json::string("string"));
  Json::Object output;
  output.emplace_back("schema", Json::object(std::move(schema)));
  output.emplace_back("render", opaque_function());
  Json::Object out;
  out.emplace_back("name", Json::string("dap"));
  out.emplace_back("description", Json::string(
      "Drive a debug adapter. action=launch starts the configured adapter and waits briefly for an entry stop; "
      "action=breakpoints sets breakpoints for a file; continue/next/stepIn/stepOut resume and wait for the next stop; "
      "threads, stack, variables and evaluate inspect the stopped target; disconnect ends the session. "
      "Adapters are configured in ~/.dsh-pi/dap.json."));
  out.emplace_back("parameters", Json::object(std::move(parameters)));
  out.emplace_back("output", Json::object(std::move(output)));
  out.emplace_back("execute", opaque_function());
  return Json::object(std::move(out));
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> createDapTool(const cppan::Json& manager, const cppan::Json& cwd) {
  (void)manager;
  (void)cwd;
  return definition();
}
[[nodiscard]] cppan::Result<cppan::Json> registerDapTool(const cppan::Json& tools, const cppan::Json& manager,
                                                          const cppan::Json& logger, const cppan::Json& cwd) {
  (void)tools;
  (void)manager;
  (void)cwd;
  if (logger.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'warn')"});
  }
  const Json* warn = logger.is_object() ? logger.find("warn") : nullptr;
  if (warn == nullptr || warn->is_null()) return opaque_undefined();
  return cppan::unexpected(cppan::PortError{"TypeError", "logger.warn is not a function"});
}
[[nodiscard]] const cppan::Json* createDapToolFast(const cppan::Json& manager, const cppan::Json& cwd) {
  static const cppan::Json value = []() {
    const cppan::Result<cppan::Json> built = createDapTool(cppan::Json(), cppan::Json());
    return built.has_value() ? *built : cppan::Json::null();
  }();
  (void)manager; (void)cwd; return &value;
}
void registerDapToolFast(const cppan::Json& tools, const cppan::Json& manager, const cppan::Json& logger,
                         const cppan::Json& cwd) {
  (void)tools; (void)manager; (void)cwd;
  if (logger.is_null()) throw cppan::PortError{"TypeError", "Cannot read properties of null (reading 'warn')"};
  const cppan::Json* warn = logger.is_object() ? logger.find("warn") : nullptr;
  if (warn == nullptr || warn->is_null()) return;
  throw cppan::PortError{"TypeError", "logger.warn is not a function"};
}
}  // namespace dap_tool
