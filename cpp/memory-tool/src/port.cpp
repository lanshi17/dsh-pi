// Port of src.tools.memory.memory-tool (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <initializer_list>
#include <string>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module memory_tool;
namespace memory_tool {
namespace {
using cppan::Json;
[[nodiscard]] Json opaque_function() { return Json::object({{"$opaque", Json::string("function")}}); }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] Json string_array(std::initializer_list<const char*> values) {
  Json::Array out;
  for (const char* value : values) out.emplace_back(Json::string(value));
  return Json::array(std::move(out));
}
[[nodiscard]] Json definition() {
  Json::Object action;
  action.emplace_back("type", Json::string("string"));
  action.emplace_back("enum", string_array({"add", "list", "search", "remove", "edit", "clear"}));
  action.emplace_back("description", Json::string("add, list, search, remove, edit, or clear"));
  Json::Object text;
  text.emplace_back("type", Json::string("string"));
  text.emplace_back("description", Json::string("Entry text for action=add or action=edit. One line; max 1000 characters."));
  Json::Object query;
  query.emplace_back("type", Json::string("string"));
  query.emplace_back("description", Json::string("Case-insensitive text filter for action=search; every whitespace-separated term must match."));
  Json::Object scope;
  scope.emplace_back("type", Json::string("string"));
  scope.emplace_back("enum", string_array({"project", "user", "all"}));
  scope.emplace_back("description", Json::string("add/remove/edit: project (default) or user. list/search: optional scope filter. clear: project (default), user, or all."));
  Json::Object index;
  index.emplace_back("type", Json::string("integer"));
  index.emplace_back("minimum", Json::real(1.0));
  index.emplace_back("description", Json::string("1-based newest-first index for action=remove or action=edit, as listed by action=list."));
  Json::Object properties;
  properties.emplace_back("action", Json::object(std::move(action)));
  properties.emplace_back("text", Json::object(std::move(text)));
  properties.emplace_back("query", Json::object(std::move(query)));
  properties.emplace_back("scope", Json::object(std::move(scope)));
  properties.emplace_back("index", Json::object(std::move(index)));
  Json::Object parameters;
  parameters.emplace_back("type", Json::string("object"));
  parameters.emplace_back("properties", Json::object(std::move(properties)));
  parameters.emplace_back("required", string_array({"action"}));
  parameters.emplace_back("additionalProperties", Json::boolean(false));
  Json::Object schema;
  schema.emplace_back("type", Json::string("string"));
  Json::Object output;
  output.emplace_back("schema", Json::object(std::move(schema)));
  output.emplace_back("render", opaque_function());
  Json::Object out;
  out.emplace_back("name", Json::string("dsh_memory"));
  out.emplace_back("description", Json::string(
      "Manage dsh-pi durable memory: facts and lessons that persist across sessions. "
      "Use it when the user asks you to remember something, or when a verified, reusable fact will save "
      "future work. Do not store transient state, guesses, or secrets (common secrets are redacted before "
      "the write). action=add appends an entry; action=list returns stored entries newest first; "
      "action=search filters by text; action=remove deletes one entry by index; action=edit replaces one "
      "entry by index; action=clear removes every entry from one scope or all scopes."));
  out.emplace_back("parameters", Json::object(std::move(parameters)));
  out.emplace_back("output", Json::object(std::move(output)));
  out.emplace_back("execute", opaque_function());
  return Json::object(std::move(out));
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> createMemoryTool(const cppan::Json& config, const cppan::Json& cwd,
                                                          const cppan::Json& runtime) {
  (void)config;
  (void)cwd;
  (void)runtime;
  return definition();
}
[[nodiscard]] cppan::Result<cppan::Json> registerMemoryTool(const cppan::Json& tools, const cppan::Json& config,
                                                            const cppan::Json& logger, const cppan::Json& cwd,
                                                            const cppan::Json& runtime) {
  (void)tools;
  (void)config;
  (void)cwd;
  (void)runtime;
  if (logger.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'warn')"});
  }
  const Json* warn = logger.is_object() ? logger.find("warn") : nullptr;
  if (warn == nullptr || warn->is_null()) return opaque_undefined();
  return cppan::unexpected(cppan::PortError{"TypeError", "logger.warn is not a function"});
}
[[nodiscard]] const cppan::Json* createMemoryToolFast(const cppan::Json& config, const cppan::Json& cwd,
                                                      const cppan::Json& runtime) {
  static const cppan::Json value = []() {
    const cppan::Result<cppan::Json> built = createMemoryTool(cppan::Json(), cppan::Json(), cppan::Json());
    return built.has_value() ? *built : cppan::Json::object();
  }();
  (void)config; (void)cwd; (void)runtime;
  return &value;
}
void registerMemoryToolFast(const cppan::Json& tools, const cppan::Json& config, const cppan::Json& logger,
                            const cppan::Json& cwd, const cppan::Json& runtime) {
  (void)tools; (void)config; (void)cwd; (void)runtime;
  if (logger.is_null()) throw cppan::PortError{"TypeError", "Cannot read properties of null (reading 'warn')"};
  const cppan::Json* warn = logger.is_object() ? logger.find("warn") : nullptr;
  if (warn == nullptr || warn->is_null()) return;
  throw cppan::PortError{"TypeError", "logger.warn is not a function"};
}
}  // namespace memory_tool
