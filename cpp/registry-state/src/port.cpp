// Port of src.shared.config.registry-state (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstdint>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module registry_state;
namespace registry_state {
namespace {
using cppan::Json;
struct ExtraField { std::string name; Json value; };
ContributionStateFast state_fast{};
std::vector<ExtraField> extra_fields;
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
void set_extra(const std::string& name, Json value) {
  for (ExtraField& field : extra_fields) {
    if (field.name == name) { field.value = std::move(value); return; }
  }
  extra_fields.push_back(ExtraField{name, std::move(value)});
}
}  // namespace
void setContributionStateFast(const cppan::Json& patch) {
  if (!patch.is_object()) return;
  for (const auto& [name, value] : patch.as_object()) {
    const Json converted = js_numbers(value);
    if (name == "active" && converted.is_bool()) { state_fast.active = converted.as_bool(); continue; }
    if (name == "themes" && converted.is_number()) { state_fast.themes = converted.as_number(); continue; }
    if (name == "hub" && converted.is_bool()) { state_fast.hub = converted.as_bool(); continue; }
    if (name == "footer" && converted.is_bool()) { state_fast.footer = converted.as_bool(); continue; }
    if (name == "settings" && converted.is_number()) { state_fast.settings = converted.as_number(); continue; }
    if (name == "completion" && converted.is_bool()) { state_fast.completion = converted.as_bool(); continue; }
    if (name == "scene" && converted.is_bool()) { state_fast.scene = converted.as_bool(); continue; }
    set_extra(name, converted);
  }
}
[[nodiscard]] ContributionStateFast contributionStateFast() { return state_fast; }
void resetContributionStateFast() {
  state_fast = ContributionStateFast{false, 0.0, false, false, 0.0, false, false};
  extra_fields.clear();
}
[[nodiscard]] cppan::Result<cppan::Json> setContributionState(const cppan::Json& patch) {
  setContributionStateFast(patch);
  return undefined_marker();
}
[[nodiscard]] cppan::Result<cppan::Json> contributionState() {
  Json::Object fields;
  fields.reserve(7 + extra_fields.size());
  fields.emplace_back("active", Json::boolean(state_fast.active));
  fields.emplace_back("themes", Json::real(state_fast.themes));
  fields.emplace_back("hub", Json::boolean(state_fast.hub));
  fields.emplace_back("footer", Json::boolean(state_fast.footer));
  fields.emplace_back("settings", Json::real(state_fast.settings));
  fields.emplace_back("completion", Json::boolean(state_fast.completion));
  fields.emplace_back("scene", Json::boolean(state_fast.scene));
  for (const ExtraField& field : extra_fields) fields.emplace_back(field.name, field.value);
  return Json::object(std::move(fields));
}
[[nodiscard]] cppan::Result<cppan::Json> resetContributionState() {
  resetContributionStateFast();
  return undefined_marker();
}
}  // namespace registry_state
