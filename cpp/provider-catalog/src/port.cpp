// Port of src.shared.providers.provider-catalog (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <optional>
#include <string>
#include <string_view>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module provider_catalog;
namespace provider_catalog {
namespace {
using cppan::Json;
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] Json js_numbers(Json value) {
  if (value.is_integer()) return Json::real(static_cast<double>(value.as_int()));
  if (value.is_array()) {
    Json::Array items;
    for (const Json& item : value.as_array()) items.push_back(js_numbers(item));
    return Json::array(std::move(items));
  }
  if (value.is_object()) {
    Json::Object fields;
    for (const auto& [name, item] : value.as_object()) fields.emplace_back(name, js_numbers(item));
    return Json::object(std::move(fields));
  }
  return value;
}
[[nodiscard]] const Json& catalog() {
  static const Json value = []() -> Json {
    std::error_code error;
    std::filesystem::path base;
    const auto exe = std::filesystem::read_symlink("/proc/self/exe", error);
    if (!error) {
      const auto root = exe.parent_path().parent_path().parent_path().parent_path();
      if (std::filesystem::exists(root / "providers.json", error)) base = root;
    }
    if (base.empty()) {
      const char* pwd = std::getenv("PWD");
      if (pwd != nullptr && *pwd != '\0') {
        base = std::filesystem::path(pwd).lexically_normal();
        if (error) base = std::filesystem::absolute(pwd, error);
      }
    }
    if (base.empty()) base = std::filesystem::current_path(error);
    std::ifstream input{base / "providers.json", std::ios::binary};
    if (!input) return Json::array();
    const std::string content((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
    try {
      Json parsed = cppan::parse(content);
      if (!parsed.is_array()) return Json::array();
      return parsed;
    } catch (...) {
      return Json::array();
    }
  }();
  return value;
}
[[nodiscard]] bool truthy(const Json* value) {
  if (value == nullptr || value->is_null()) return false;
  if (value->is_bool()) return value->as_bool();
  if (value->is_number()) return value->as_number() != 0.0;
  if (value->is_string()) return !value->as_string().empty();
  return true;
}
[[nodiscard]] std::string normalized_endpoint(std::string_view base) {
  if (base.ends_with("/v1/")) return std::string(base.substr(0, base.size() - 4));
  if (base.ends_with("/v1")) return std::string(base.substr(0, base.size() - 3));
  if (base.ends_with("/")) return std::string(base.substr(0, base.size() - 1));
  return std::string(base);
}
[[nodiscard]] std::optional<Json> find_defaults(const Json* api, const Json* base_url, std::string_view api_name,
                                               std::string_view protocol) {
  if (api == nullptr || !api->is_string() || api->as_string() != api_name) return std::nullopt;
  if (base_url == nullptr || !base_url->is_string()) return std::nullopt;
  const std::string base = normalized_endpoint(base_url->as_string());
  const Json& rows = catalog();
  for (const Json& row : rows.as_array()) {
    if (!row.is_object()) continue;
    const Json* row_api = row.find("api");
    const Json* row_base = row.find("baseUrl");
    if (row_api == nullptr || !row_api->is_string() || row_api->as_string() != api_name) continue;
    if (row_base == nullptr || !row_base->is_string() || row_base->as_string() != base) continue;
    const Json* defaults = row.find(protocol);
    if (!truthy(defaults)) continue;
    return *defaults;
  }
  return std::nullopt;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> responsesDefaults(const cppan::Json& api, const cppan::Json& baseURL) {
  const auto found = find_defaults(&api, &baseURL, "openai-responses", "responses");
  if (!found) return opaque_undefined();
  return js_numbers(*found);
}
[[nodiscard]] cppan::Result<cppan::Json> anthropicDefaults(const cppan::Json& api, const cppan::Json& baseURL) {
  const auto found = find_defaults(&api, &baseURL, "anthropic-messages", "anthropic");
  if (!found) return opaque_undefined();
  return js_numbers(*found);
}
[[nodiscard]] cppan::Result<cppan::Json> providerDefaults(const cppan::Json& api, const cppan::Json& baseURL) {
  auto found = find_defaults(&api, &baseURL, "openai-responses", "responses");
  if (!found) found = find_defaults(&api, &baseURL, "anthropic-messages", "anthropic");
  if (!found) return opaque_undefined();
  return js_numbers(*found);
}
[[nodiscard]] cppan::Result<cppan::Json> providerCatalogEntry(std::string_view id) {
  const Json& rows = catalog();
  for (const Json& row : rows.as_array()) {
    if (!row.is_object()) continue;
    const Json* row_id = row.find("id");
    if (row_id != nullptr && row_id->is_string() && row_id->as_string() == id) return js_numbers(row);
  }
  return opaque_undefined();
}
}  // namespace provider_catalog
