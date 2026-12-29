// Port of src.terminal.omp.image-store (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <optional>
#include <string>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module image_store;
namespace image_store {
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
std::optional<Json> active_store;
}  // namespace
void setCompatImagesFast(const cppan::Json& store) { active_store = js_numbers(store); }
[[nodiscard]] const cppan::Json* compatImagesFast() {
  return active_store.has_value() ? &*active_store : nullptr;
}
[[nodiscard]] cppan::Result<cppan::Json> setCompatImages(const cppan::Json& store) {
  setCompatImagesFast(store);
  return opaque_undefined();
}
[[nodiscard]] cppan::Result<cppan::Json> compatImages() {
  const cppan::Json* result = compatImagesFast();
  if (result == nullptr) return opaque_undefined();
  return *result;
}
}  // namespace image_store
