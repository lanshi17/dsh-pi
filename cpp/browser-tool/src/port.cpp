// Port of src.tools.browser.browser-tool (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <initializer_list>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module browser_tool;
namespace browser_tool {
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
[[nodiscard]] Json definition() {
  Json::Object action;
  action.emplace_back("type", Json::string("string"));
  action.emplace_back("enum", string_array({"open", "snapshot", "click", "type", "eval", "screenshot", "close"}));
  action.emplace_back("description", Json::string("open, snapshot, click, type, eval, screenshot, or close"));
  Json::Object properties;
  properties.emplace_back("action", Json::object(std::move(action)));
  properties.emplace_back("url", field("string", "open: http(s) URL to navigate to."));
  properties.emplace_back("selector", field("string", "snapshot/click/type: CSS selector."));
  properties.emplace_back("text", field("string", "type: text to enter."));
  properties.emplace_back("expression", field("string", "eval: JavaScript expression (awaited)."));
  properties.emplace_back("path", field("string", "screenshot: PNG path inside this workspace’s private data directory."));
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
  out.emplace_back("name", Json::string("browser"));
  out.emplace_back("description", Json::string(
      "Drive the local Chrome over CDP. action=open navigates to an http(s) URL; snapshot returns the title, URL and visible text "
      "(optionally scoped by selector); click and type act on a CSS selector; eval runs a JavaScript expression in the page; "
      "screenshot writes a PNG to workspace data (default browser/<time>.png); close ends the session. "
      "Configure the DevTools endpoint in ~/.dsh-pi/browser.json."));
  out.emplace_back("parameters", Json::object(std::move(parameters)));
  out.emplace_back("output", Json::object(std::move(output)));
  out.emplace_back("execute", opaque_function());
  return Json::object(std::move(out));
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> createBrowserTool(const cppan::Json& manager, const cppan::Json& cwd) {
  (void)manager;
  (void)cwd;
  return definition();
}
[[nodiscard]] cppan::Result<cppan::Json> registerBrowserTool(const cppan::Json& tools, const cppan::Json& manager,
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
[[nodiscard]] const cppan::Json* createBrowserToolFast(const cppan::Json& manager, const cppan::Json& cwd) {
  static const cppan::Json value = []() {
    const cppan::Result<cppan::Json> built = createBrowserTool(cppan::Json(), cppan::Json());
    return built.has_value() ? *built : cppan::Json::null();
  }();
  (void)manager; (void)cwd; return &value;
}
void registerBrowserToolFast(const cppan::Json& tools, const cppan::Json& manager, const cppan::Json& logger,
                             const cppan::Json& cwd) {
  (void)tools; (void)manager; (void)cwd;
  if (logger.is_null()) throw cppan::PortError{"TypeError", "Cannot read properties of null (reading 'warn')"};
  const cppan::Json* warn = logger.is_object() ? logger.find("warn") : nullptr;
  if (warn == nullptr || warn->is_null()) return;
  throw cppan::PortError{"TypeError", "logger.warn is not a function"};
}
}  // namespace browser_tool
