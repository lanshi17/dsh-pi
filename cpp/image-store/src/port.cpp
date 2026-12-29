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
const cppan::Json* fast_store = nullptr;
bool fast_store_set = false;
void setCompatImagesFast(const cppan::Json& store) {
  fast_store = &store;
  fast_store_set = true;
}
[[nodiscard]] const cppan::Json* compatImagesFast() {
  return fast_store_set ? fast_store : nullptr;
}
[[nodiscard]] cppan::Result<cppan::Json> setCompatImages(const cppan::Json& store) {
  active_store = js_numbers(store);
  return opaque_undefined();
}
[[nodiscard]] cppan::Result<cppan::Json> compatImages() {
  if (!active_store.has_value()) return opaque_undefined();
  return *active_store;
}
}  // namespace image_store
