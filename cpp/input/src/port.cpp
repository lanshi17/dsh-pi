// Port of src.providers.anthropic.input (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module input;
namespace input {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] Json js_numbers(Json value) {
  if (value.is_integer()) return Json::real(static_cast<double>(value.as_int()));
  if (value.is_array()) { Json::Array items; for (const Json& item : value.as_array()) items.push_back(js_numbers(item)); return Json::array(std::move(items)); }
  if (value.is_object()) { Json::Object fields; for (const auto& [name, item] : value.as_object()) fields.emplace_back(name, js_numbers(item)); return Json::object(std::move(fields)); }
  return value;
}
[[nodiscard]] const Json* get(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
[[nodiscard]] bool truthy(const Json* value) {
  if (value == nullptr || value->is_null()) return false;
  if (value->is_bool()) return value->as_bool();
  if (value->is_number()) return value->as_number() != 0.0 && !std::isnan(value->as_number());
  if (value->is_string()) return !value->as_string().empty();
  return true;
}
[[nodiscard]] bool field_is_string(const Json* value, std::string_view expected) {
  return value != nullptr && value->is_string() && value->as_string() == expected;
}
[[nodiscard]] bool starts_with_ci(std::string_view text, std::string_view prefix) {
  if (text.size() < prefix.size()) return false;
  for (std::size_t i = 0; i < prefix.size(); ++i) {
    char ch = text[i];
    if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch - 'A' + 'a');
    if (ch != prefix[i]) return false;
  }
  return true;
}
[[nodiscard]] std::string_view map_model_view(std::string_view model) {
  if (model == "deepseek-flash" || model == "deepseek-v4-pro") return model;
  if (model == "deepseek-v4-flash-vision-exp") return "deepseek-flash";
  if (starts_with_ci(model, "claude-opus")) return "deepseek-v4-pro";
  if (starts_with_ci(model, "claude")) return "deepseek-flash";
  return {};
}
[[nodiscard]] bool immediate_tool(std::string_view name) {
  static constexpr const char* tools[] = {"read", "read_image", "edit", "write", "bash", "run_code", "apply_patch", "web_search", "web_fetch"};
  for (const char* tool : tools) if (name == tool) return true;
  return false;
}
[[nodiscard]] const cppan::Json& empty_array() {
  static const cppan::Json value = cppan::Json::array();
  return value;
}
}  // namespace
[[nodiscard]] std::string_view mapAnthropicModelFast(std::string_view model) {
  return map_model_view(model);
}
[[nodiscard]] const cppan::Json* anthropicCapabilityFast(std::string_view model, const cppan::Json& capabilities) {
  const std::string_view mapped = map_model_view(model);
  if (mapped.empty()) return nullptr;
  if (capabilities.is_null()) throw type_error("Cannot read properties of null (reading 'find')");
  if (!capabilities.is_array()) throw type_error("capabilities.find is not a function");
  for (const Json& entry : capabilities.as_array()) {
    if (entry.is_null()) throw type_error("Cannot read properties of null (reading 'id')");
    const Json* id = get(entry, "id");
    if (id != nullptr && id->is_string() && id->as_string() == mapped) return &entry;
  }
  return nullptr;
}
[[nodiscard]] std::string_view anthropicWebModeFast(const cppan::Json& schemas, const cppan::Json& capability,
                                                   const cppan::Json& config, const cppan::Json& env) {
  if (config.is_null()) throw type_error("Cannot read properties of null (reading 'anthropicWebSearch')");
  const Json* option = get(config, "anthropicWebSearch");
  if (field_is_string(option, "off") || field_is_string(option, "external")) return "none";
  if (field_is_string(option, "auto")) {
    if (env.is_null()) throw type_error("Cannot read properties of null (reading 'DSH_WEB_SEARCH_PROVIDER')");
    const Json* provider = get(env, "DSH_WEB_SEARCH_PROVIDER");
    if (truthy(provider)) return "none";
  }
  if (schemas.is_null()) throw type_error("Cannot read properties of null (reading 'some')");
  if (!schemas.is_array()) throw type_error("schemas.some is not a function");
  bool wants_search = false, wants_fetch = false;
  for (const Json& tool : schemas.as_array()) {
    if (tool.is_null()) throw type_error("Cannot read properties of null (reading 'name')");
    const Json* name = get(tool, "name");
    if (name != nullptr && name->is_string()) {
      if (name->as_string() == "web_search") wants_search = true;
      if (name->as_string() == "web_fetch") wants_fetch = true;
    }
  }
  if (capability.is_null()) throw type_error("Cannot read properties of null (reading 'toolSearch')");
  const Json* tool_search = get(capability, "toolSearch");
  bool deferred = false;
  if (truthy(tool_search)) {
    const Json* defer_loading = get(config, "anthropicDeferLoading");
    const bool defer_allowed = !(defer_loading != nullptr && defer_loading->is_bool() && !defer_loading->as_bool());
    if (defer_allowed) {
      for (const Json& tool : schemas.as_array()) {
        const Json* defer = get(tool, "deferLoading");
        const bool per_tool = defer != nullptr && defer->is_bool() && defer->as_bool();
        const Json* name = get(tool, "name");
        if (per_tool || name == nullptr || !name->is_string() || !immediate_tool(name->as_string())) {
          deferred = true;
          break;
        }
      }
    }
  }
  if (field_is_string(option, "auto") && deferred) return "none";
  const Json* web_search = get(capability, "webSearch");
  if (field_is_string(web_search, "deepseek_web_search")) {
    return wants_search || wants_fetch ? "deepseek" : "none";
  }
  if (field_is_string(web_search, "web_search_20250305") || field_is_string(web_search, "web_search")) {
    return wants_search ? "standard" : "none";
  }
  return "none";
}
[[nodiscard]] const cppan::Json* anthropicToolUpdateFast(const cppan::Json& capability, const cppan::Json& config,
                                                         const cppan::Json& web) {
  if (config.is_null()) throw type_error("Cannot read properties of null (reading 'anthropicDeferLoading')");
  const Json* defer_loading = get(config, "anthropicDeferLoading");
  if (defer_loading != nullptr && defer_loading->is_bool() && !defer_loading->as_bool()) return nullptr;
  if (field_is_string(&web, "deepseek")) return nullptr;
  if (capability.is_null()) throw type_error("Cannot read properties of null (reading 'toolUpdate')");
  const Json* update = get(capability, "toolUpdate");
  return update;
}
[[nodiscard]] const cppan::Json* anthropicToolDeclarationsFast(const cppan::Json& schemas,
                                                              const cppan::Json& capability,
                                                              const cppan::Json& config, const cppan::Json& web) {
  if (schemas.is_null() || !schemas.is_array()) throw type_error("schemas is not iterable");
  if (schemas.as_array().empty()) return &empty_array();
  static thread_local Json storage;
  Json::Array declarations;
  const std::string_view web_text = web.is_string() ? std::string_view(web.as_string()) : std::string_view{};
  for (const Json& schema : schemas.as_array()) {
    if (schema.is_null()) throw type_error("Cannot destructure property 'name' of 'schema' as it is null.");
    const Json* name = get(schema, "name");
    const Json* description = get(schema, "description");
    const Json* parameters = get(schema, "parameters");
    if (field_is_string(name, "web_search")) {
      if (config.is_null()) throw type_error("Cannot read properties of null (reading 'anthropicWebSearch')");
      const Json* option = get(config, "anthropicWebSearch");
      if (field_is_string(option, "off")) continue;
      if (web_text == "deepseek") { declarations.push_back(Json::object({{"type", Json::string("deepseek_web_search")}, {"name", Json::string("deepseek_web_search")}})); continue; }
      if (web_text == "standard") { declarations.push_back(Json::object({{"type", Json::string("web_search_20250305")}, {"name", Json::string("web_search")}})); continue; }
    }
    if (field_is_string(name, "web_fetch") && web_text == "deepseek") {
      declarations.push_back(Json::object({{"type", Json::string("deepseek_read_url")}, {"name", Json::string("deepseek_read_url")}}));
      continue;
    }
    bool deferred = false;
    const Json* defer = get(schema, "deferLoading");
    if (defer != nullptr && defer->is_bool() && defer->as_bool()) {
      if (capability.is_null()) throw type_error("Cannot read properties of null (reading 'toolSearch')");
      const Json* tool_search = get(capability, "toolSearch");
      if (truthy(tool_search)) {
        if (config.is_null()) throw type_error("Cannot read properties of null (reading 'anthropicDeferLoading')");
        const Json* defer_loading = get(config, "anthropicDeferLoading");
        const bool defer_allowed = !(defer_loading != nullptr && defer_loading->is_bool() && !defer_loading->as_bool());
        if (defer_allowed && web_text != "deepseek") deferred = true;
      }
    }
    Json::Object declaration;
    declaration.emplace_back("name", name != nullptr ? *name : opaque_undefined());
    declaration.emplace_back("description", description != nullptr ? *description : opaque_undefined());
    declaration.emplace_back("input_schema", parameters != nullptr ? *parameters : opaque_undefined());
    if (deferred) declaration.emplace_back("defer_loading", Json::boolean(true));
    declarations.push_back(js_numbers(Json::object(std::move(declaration))));
  }
  storage = Json::array(std::move(declarations));
  return &storage;
}
[[nodiscard]] cppan::Result<cppan::Json> mapAnthropicModel(std::string_view model) {
  const std::string_view mapped = mapAnthropicModelFast(model);
  if (mapped.empty()) return opaque_undefined();
  return Json::string(std::string(mapped));
}
[[nodiscard]] cppan::Result<cppan::Json> anthropicCapability(std::string_view model, const cppan::Json& capabilities) {
  try {
    const cppan::Json* entry = anthropicCapabilityFast(model, capabilities);
    if (entry == nullptr) return opaque_undefined();
    return js_numbers(*entry);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<cppan::Json> anthropicWebMode(const cppan::Json& schemas, const cppan::Json& capability,
                                                          const cppan::Json& config, const cppan::Json& env) {
  try {
    return Json::string(std::string(anthropicWebModeFast(schemas, capability, config, env)));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<cppan::Json> anthropicToolUpdate(const cppan::Json& capability, const cppan::Json& config,
                                                              const cppan::Json& web) {
  try {
    const cppan::Json* update = anthropicToolUpdateFast(capability, config, web);
    return update != nullptr ? *update : opaque_undefined();
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<cppan::Json> anthropicToolDeclarations(const cppan::Json& schemas,
                                                                   const cppan::Json& capability,
                                                                   const cppan::Json& config, const cppan::Json& web) {
  try {
    return *anthropicToolDeclarationsFast(schemas, capability, config, web);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace input
