// Port of src.tools.tool-helpers (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <initializer_list>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module tool_helpers;
namespace tool_helpers {
namespace {
using cppan::Json;
[[nodiscard]] Json opaque_function() { return Json::object({{"$opaque", Json::string("function")}}); }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] Json js_value(const Json& value) {
  if (value.is_integer()) return Json::real(value.as_number());
  if (value.is_array()) {
    Json::Array items;
    for (const Json& item : value.as_array()) items.emplace_back(js_value(item));
    return Json::array(std::move(items));
  }
  if (value.is_object()) {
    Json::Object fields;
    for (const auto& [key, item] : value.as_object()) fields.emplace_back(key, js_value(item));
    return Json::object(std::move(fields));
  }
  return value;
}
[[nodiscard]] const Json* prop(const Json& object, std::string_view key) {
  return object.is_object() ? object.find(key) : nullptr;
}
[[nodiscard]] bool truthy(const Json* value) {
  if (value == nullptr || value->is_null()) return false;
  if (value->is_bool()) return value->as_bool();
  if (value->is_number()) return value->as_number() != 0.0;
  if (value->is_string()) return !value->as_string().empty();
  return true;
}
[[nodiscard]] Json or_undefined(const Json* value) {
  return value == nullptr ? opaque_undefined() : js_value(*value);
}
[[nodiscard]] Json string_array(std::initializer_list<const char*> values) {
  Json::Array out;
  for (const char* value : values) out.emplace_back(Json::string(value));
  return Json::array(std::move(out));
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> createScopedCrudTool(const cppan::Json& adapter, const cppan::Json& cwd) {
  (void)cwd;
  if (adapter.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'supportsSearch')"});
  }
  const bool search = truthy(prop(adapter, "supportsSearch"));
  const char* action_list = search ? "add, list, search, remove, edit, or clear" : "add, list, remove, edit, or clear";
  Json::Object action;
  action.emplace_back("type", Json::string("string"));
  action.emplace_back("enum", search ? string_array({"add", "list", "search", "remove", "edit", "clear"})
                                      : string_array({"add", "list", "remove", "edit", "clear"}));
  action.emplace_back("description", Json::string(action_list));
  Json::Object text;
  text.emplace_back("type", Json::string("string"));
  text.emplace_back("description", or_undefined(prop(adapter, "textDescription")));
  Json::Object properties;
  properties.emplace_back("action", Json::object(std::move(action)));
  properties.emplace_back("text", Json::object(std::move(text)));
  if (search) {
    const Json* query_description = prop(adapter, "queryDescription");
    Json query_desc = (query_description == nullptr || query_description->is_null()) ? Json::string("")
                                                                                    : js_value(*query_description);
    Json::Object query;
    query.emplace_back("type", Json::string("string"));
    query.emplace_back("description", std::move(query_desc));
    properties.emplace_back("query", Json::object(std::move(query)));
  }
  Json::Object scope;
  scope.emplace_back("type", Json::string("string"));
  scope.emplace_back("enum", string_array({"project", "user", "all"}));
  scope.emplace_back("description", or_undefined(prop(adapter, "scopeDescription")));
  properties.emplace_back("scope", Json::object(std::move(scope)));
  Json::Object index;
  index.emplace_back("type", Json::string("integer"));
  index.emplace_back("minimum", Json::real(1.0));
  index.emplace_back("description", or_undefined(prop(adapter, "indexDescription")));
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
  out.emplace_back("name", or_undefined(prop(adapter, "name")));
  out.emplace_back("description", or_undefined(prop(adapter, "description")));
  out.emplace_back("parameters", Json::object(std::move(parameters)));
  out.emplace_back("output", Json::object(std::move(output)));
  out.emplace_back("execute", opaque_function());
  return Json::object(std::move(out));
}
[[nodiscard]] cppan::Result<cppan::Json> registerOptionalTool(const cppan::Json& tools, const cppan::Json& definition,
                                                              const cppan::Json& logger, const cppan::Json& options) {
  (void)tools;
  (void)options;
  if (logger.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'warn')"});
  }
  const Json* warn = prop(logger, "warn");
  if (warn == nullptr || warn->is_null()) return opaque_undefined();
  // The optional call evaluates the template argument before rejecting a non-callable warn.
  if (definition.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'name')"});
  }
  return cppan::unexpected(cppan::PortError{"TypeError", "logger.warn is not a function"});
}
[[nodiscard]] const cppan::Json* createScopedCrudToolFast(const cppan::Json& adapter, const cppan::Json& cwd) {
  (void)cwd;
  if (adapter.is_null()) throw cppan::PortError{"TypeError", "Cannot read properties of null (reading 'supportsSearch')"};
  if (adapter.is_object()) {
    static thread_local cppan::Json storage;
    const cppan::Result<cppan::Json> built = createScopedCrudTool(adapter, cppan::Json());
    if (!built.has_value()) throw built.error();
    storage = *built;
    return &storage;
  }
  static const cppan::Json value = []() {
    const cppan::Result<cppan::Json> built = createScopedCrudTool(cppan::Json::object(), cppan::Json());
    return built.has_value() ? *built : cppan::Json::null();
  }();
  return &value;
}
void registerOptionalToolFast(const cppan::Json& tools, const cppan::Json& definition, const cppan::Json& logger,
                              const cppan::Json& options) {
  (void)tools; (void)options;
  if (logger.is_null()) throw cppan::PortError{"TypeError", "Cannot read properties of null (reading 'warn')"};
  const cppan::Json* warn = prop(logger, "warn");
  if (warn == nullptr || warn->is_null()) return;
  if (definition.is_null()) throw cppan::PortError{"TypeError", "Cannot read properties of null (reading 'name')"};
  throw cppan::PortError{"TypeError", "logger.warn is not a function"};
}
}  // namespace tool_helpers
