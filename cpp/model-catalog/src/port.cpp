// Port of src.providers.models.model-catalog (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module model_catalog;
namespace model_catalog {
namespace {
using cppan::Json;
[[nodiscard]] Json opaque_map() { return Json::object({{"$opaque", Json::string("Map")}}); }
[[nodiscard]] cppan::PortError type_error(std::string message) { return cppan::PortError{"TypeError", std::move(message)}; }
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
[[nodiscard]] bool same_value(const Json* left, const Json* right) {
  if (left == nullptr && right == nullptr) return true;
  if (left == nullptr || right == nullptr) return false;
  if (left->is_string() && right->is_string()) return left->as_string() == right->as_string();
  if (left->is_number() && right->is_number()) return left->as_number() == right->as_number();
  if (left->is_null() && right->is_null()) return true;
  if (left->is_bool() && right->is_bool()) return left->as_bool() == right->as_bool();
  return false;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> readDeclaredProviderModels(const cppan::Json& ctx) {
  (void)ctx;
  return opaque_map();
}
[[nodiscard]] cppan::Result<cppan::Json> mergeDeclaredModels(std::string_view provider,
                                                             const cppan::Json& advertised,
                                                             const cppan::Json& declared) {
  if (!advertised.is_array()) return cppan::unexpected(type_error("advertised is not iterable"));
  if (!declared.is_array()) return cppan::unexpected(type_error("declared is not iterable"));
  Json::Array models;
  std::vector<const Json*> seen;
  for (const Json& model : advertised.as_array()) {
    models.push_back(js_numbers(model));
    if (model.is_object()) seen.push_back(model.find("id"));
    else seen.push_back(nullptr);
  }
  for (const Json& model : declared.as_array()) {
    if (!model.is_object()) {
      return cppan::unexpected(type_error("Cannot read properties of null (reading 'id')"));
    }
    const Json* id = model.find("id");
    bool known = false;
    for (const Json* existing : seen) {
      if (same_value(existing, id)) { known = true; break; }
    }
    if (known) continue;
    seen.push_back(id);
    const Json* name = model.find("name");
    Json::Object entry;
    entry.emplace_back("provider", Json::string(std::string(provider)));
    entry.emplace_back("id", id != nullptr ? js_numbers(*id) : Json::null());
    if (name != nullptr && !name->is_null()) entry.emplace_back("name", js_numbers(*name));
    else entry.emplace_back("name", id != nullptr ? js_numbers(*id) : Json::null());
    models.push_back(Json::object(std::move(entry)));
  }
  return Json::array(std::move(models));
}
}  // namespace model_catalog
