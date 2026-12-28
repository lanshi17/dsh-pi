// Port of src.shared.config.registry-state (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstdint>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module registry_state;
namespace registry_state {
namespace {
using cppan::Json;
[[nodiscard]] Json default_state() {
  Json::Object object;
  object.emplace_back("active", Json::boolean(false));
  object.emplace_back("themes", Json::real(0.0));
  object.emplace_back("hub", Json::boolean(false));
  object.emplace_back("footer", Json::boolean(false));
  object.emplace_back("settings", Json::real(0.0));
  object.emplace_back("completion", Json::boolean(false));
  object.emplace_back("scene", Json::boolean(false));
  return Json::object(std::move(object));
}
Json current = default_state();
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
[[nodiscard]] Json undefined_marker() {
  Json::Object object;
  object.emplace_back("$opaque", Json::string("undefined"));
  return Json::object(std::move(object));
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> setContributionState(const cppan::Json& patch) {
  if (patch.is_object()) {
    Json::Object fields = current.as_object();
    for (const auto& [name, value] : patch.as_object()) {
      const Json converted = js_numbers(value);
      bool updated = false;
      for (auto& [existing, item] : fields) {
        if (existing == name) { item = converted; updated = true; break; }
      }
      if (!updated) fields.emplace_back(name, converted);
    }
    current = Json::object(std::move(fields));
  }
  return undefined_marker();
}
[[nodiscard]] cppan::Result<cppan::Json> contributionState() { return js_numbers(current); }
[[nodiscard]] cppan::Result<cppan::Json> resetContributionState() {
  current = default_state();
  return undefined_marker();
}
}  // namespace registry_state
