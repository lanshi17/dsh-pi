// Port of src.shared.providers.provider-profiles (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module provider_profiles;
namespace provider_profiles {
namespace {
using cppan::Json;
[[nodiscard]] Json undefined_marker() {
  return Json::object({{"$opaque", Json::string("undefined")}});
}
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
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
[[nodiscard]] const Json* property(const Json* value, std::string_view name) {
  return value != nullptr && value->is_object() ? value->find(name) : nullptr;
}
[[nodiscard]] bool same_json(const Json* left, const Json* right) {
  if (left == nullptr && right == nullptr) return true;
  if (left == nullptr || right == nullptr) return false;
  if (left->is_number() && right->is_number()) return left->as_number() == right->as_number();
  if (left->is_string() && right->is_string()) return left->as_string() == right->as_string();
  if (left->is_null() && right->is_null()) return true;
  if (left->is_bool() && right->is_bool()) return left->as_bool() == right->as_bool();
  return false;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> settingsValueAt(const cppan::Json& root, const cppan::Json& path) {
  const Json* current = &root;
  const auto step = [&](std::string_view key) -> bool {
    if (current == nullptr || !current->is_object()) { current = nullptr; return false; }
    const Json* next = current->find(key);
    current = next;
    return next != nullptr;
  };
  if (path.is_array()) {
    for (const Json& key : path.as_array()) {
      const std::string name = key.is_string() ? key.as_string() : "";
      if (!step(name)) break;
    }
  } else if (path.is_string()) {
    for (const char ch : path.as_string()) if (!step(std::string_view(&ch, 1))) break;
  } else {
    return cppan::unexpected(type_error("path is not iterable"));
  }
  if (current == nullptr) return undefined_marker();
  return js_numbers(*current);
}
[[nodiscard]] cppan::Result<bool> sameRoute(const cppan::Json& left, const cppan::Json& right) {
  if (left.is_null() || right.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'provider')"));
  }
  return same_json(property(&left, "provider"), property(&right, "provider")) &&
         same_json(property(&left, "model"), property(&right, "model"));
}
[[nodiscard]] cppan::Result<cppan::Json> readProviderProfiles(const cppan::Json& ctx) {
  // JSON inputs cannot supply callable settings/context methods; the optional lookup yields no service.
  (void)ctx;
  return Json::object({{"$opaque", Json::string("Map")}});
}
}  // namespace provider_profiles
