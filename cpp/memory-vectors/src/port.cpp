// Port of src.tools.memory.memory-vectors (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module memory_vectors;
namespace memory_vectors {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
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
[[nodiscard]] bool strict_equal(const Json* left, const Json* right) {
  if (left == nullptr || right == nullptr) return left == right;
  if (left->is_null() || right->is_null()) return left->is_null() && right->is_null();
  if (left->is_bool() || right->is_bool()) {
    return left->is_bool() && right->is_bool() && left->as_bool() == right->as_bool();
  }
  if (left->is_number() || right->is_number()) {
    return left->is_number() && right->is_number() && left->as_number() == right->as_number();
  }
  if (left->is_string() || right->is_string()) {
    return left->is_string() && right->is_string() && left->as_string() == right->as_string();
  }
  return false;
}
[[nodiscard]] const Json* field(const Json& value, const char* key) {
  return value.is_object() ? value.find(key) : nullptr;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> scopedEntries(const cppan::Json& entries, const cppan::Json& scope) {
  if (entries.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'filter')"));
  if (!entries.is_array()) return cppan::unexpected(type_error("entries.filter is not a function"));
  Json::Array out;
  for (const Json& entry : entries.as_array()) {
    if (entry.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'scope')"));
    const Json* entry_scope = field(entry, "scope");
    if (strict_equal(entry_scope, &scope)) out.push_back(entry);
  }
  return js_numbers(Json::array(std::move(out)));
}
}  // namespace memory_vectors
