// Port of src.tools.lsp.lsp-tool (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <initializer_list>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module lsp_tool;
namespace lsp_tool {
namespace {
using cppan::Json;
[[nodiscard]] Json opaque_function() { return Json::object({{"$opaque", Json::string("function")}}); }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] Json string_array(std::initializer_list<const char*> values) {
  Json::Array out;
  for (const char* value : values) out.emplace_back(Json::string(value));
  return Json::array(std::move(out));
}
[[nodiscard]] Json field(std::string_view type, std::string_view description) {
  Json::Object out;
  out.emplace_back("type", Json::string(std::string(type)));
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
  action.emplace_back("enum", string_array({"hover", "definition", "references", "diagnostics"}));
  action.emplace_back("description", Json::string("hover, definition, references, or diagnostics"));
  Json::Object properties;
  properties.emplace_back("action", Json::object(std::move(action)));
  properties.emplace_back("file", field("string", "File path, relative to the workspace or absolute."));
  properties.emplace_back("line", integer_field("1-based line for hover, definition and references."));
  properties.emplace_back("column", integer_field("1-based column for hover, definition and references."));
  Json::Object parameters;
  parameters.emplace_back("type", Json::string("object"));
  parameters.emplace_back("properties", Json::object(std::move(properties)));
  parameters.emplace_back("required", string_array({"action", "file"}));
  Json::Object schema;
  schema.emplace_back("type", Json::string("string"));
  Json::Object output;
  output.emplace_back("schema", Json::object(std::move(schema)));
  output.emplace_back("render", opaque_function());
  Json::Object out;
  out.emplace_back("name", Json::string("lsp"));
  out.emplace_back("description", Json::string(
      "Query the language server for one file. action=hover returns the type/doc text at line:column; "
      "action=definition returns definition locations; action=references returns reference locations; "
      "action=diagnostics returns the diagnostics the server publishes for the file. "
      "line and column are 1-based and required for hover/definition/references. "
      "Servers are configured in ~/.dsh-pi/lsp.json (built-in defaults for TypeScript, Python, Rust and Go)."));
  out.emplace_back("parameters", Json::object(std::move(parameters)));
  out.emplace_back("output", Json::object(std::move(output)));
  out.emplace_back("execute", opaque_function());
  return Json::object(std::move(out));
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> createLspTool(const cppan::Json& manager, const cppan::Json& cwd) {
  (void)manager;
  (void)cwd;
  return definition();
}
[[nodiscard]] cppan::Result<cppan::Json> registerLspTool(const cppan::Json& tools, const cppan::Json& manager,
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
[[nodiscard]] const cppan::Json* createLspToolFast(const cppan::Json& manager, const cppan::Json& cwd) {
  static const cppan::Json value = []() {
    const cppan::Result<cppan::Json> built = createLspTool(cppan::Json(), cppan::Json());
    return built.has_value() ? *built : cppan::Json::object();
  }();
  (void)manager; (void)cwd;
  return &value;
}
void registerLspToolFast(const cppan::Json& tools, const cppan::Json& manager, const cppan::Json& logger,
                         const cppan::Json& cwd) {
  (void)tools; (void)manager; (void)cwd;
  if (logger.is_null()) throw cppan::PortError{"TypeError", "Cannot read properties of null (reading 'warn')"};
  const cppan::Json* warn = logger.is_object() ? logger.find("warn") : nullptr;
  if (warn == nullptr || warn->is_null()) return;
  throw cppan::PortError{"TypeError", "logger.warn is not a function"};
}
}  // namespace lsp_tool
