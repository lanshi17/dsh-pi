// Port of src.terminal.chat.settings.provider-view (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module provider_view;
namespace provider_view {
namespace {
using cppan::Json;
[[nodiscard]] bool is_ws(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 ||
         cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 ||
         cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] std::optional<std::uint32_t> decode_utf8(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2
                          : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) return std::nullopt;
  std::uint32_t cp = length == 1 ? static_cast<std::uint32_t>(first)
                   : static_cast<std::uint32_t>(first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t offset = 1; offset < length; ++offset) {
    const unsigned char next = static_cast<unsigned char>(text[index + offset]);
    if ((next & 0xC0) != 0x80) return std::nullopt;
    cp = (cp << 6) | static_cast<std::uint32_t>(next & 0x3F);
  }
  index += length;
  return cp;
}
[[nodiscard]] std::string trim_ws(std::string_view text) {
  std::size_t start = 0;
  while (start < text.size()) {
    std::size_t next = start;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_ws(*cp)) break;
    start = next;
  }
  std::size_t cursor = start, end = start;
  while (cursor < text.size()) {
    std::size_t next = cursor;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { end = text.size(); break; }
    if (!is_ws(*cp)) end = next;
    cursor = next;
  }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] bool truthy(const Json* value) {
  if (value == nullptr) return false;
  if (value->is_null()) return false;
  if (value->is_bool()) return value->as_bool();
  if (value->is_number()) return value->as_number() != 0.0;
  if (value->is_string()) return !value->as_string().empty();
  return true;
}
[[nodiscard]] bool is_record(const Json* value) {
  return value != nullptr && value->is_object();
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
[[nodiscard]] Json row(std::string text, bool bold, bool selectable) {
  Json::Object object;
  object.emplace_back("text", Json::string(std::move(text)));
  if (bold) object.emplace_back("bold", Json::boolean(true));
  object.emplace_back("selectable", Json::boolean(selectable));
  return Json::object(std::move(object));
}
[[nodiscard]] double count_models(const Json& profile) {
  if (!profile.is_object()) return 0;
  const Json* models = profile.find("models");
  if (models == nullptr || !models->is_array()) return 0;
  double count = 0;
  for (const Json& entry : models->as_array()) {
    if (!is_record(&entry)) continue;
    const Json* id = entry.find("id");
    if (id != nullptr && id->is_string() && !id->as_string().empty()) count += 1;
  }
  return count;
}
}  // namespace
[[nodiscard]] double declaredModelCountFast(const cppan::Json& profile) {
  if (profile.is_object()) {
    const Json* models = profile.find("models");
    if (models == nullptr || !models->is_array()) return 0;
    return count_models(profile);
  }
  if (profile.is_null()) throw type_error("Cannot read properties of null (reading 'models')");
  return 0;
}
[[nodiscard]] RowFast modelProviderRowFast(const cppan::Json& spec, const cppan::Json& t) {
  (void)t;
  if (!spec.is_object()) throw type_error("Cannot read properties of null (reading 'profile')");
  const Json* profile = spec.find("profile");
  const bool has_profile = profile != nullptr;
  std::optional<std::string> display;
  bool display_null = false;
  bool display_undefined = false;
  if (profile != nullptr && profile->is_object()) {
    const Json* value = profile->find("displayName");
    if (value != nullptr && value->is_string()) {
      const std::string trimmed = trim_ws(value->as_string());
      if (!trimmed.empty()) display = trimmed;
    }
  }
  const Json* name_field = spec.find("name");
  const std::string_view name = name_field != nullptr && name_field->is_string() ? name_field->as_string() : "";
  if (!display.has_value()) {
    const Json* label = spec.find("label");
    if (label == nullptr) display_undefined = true;
    else if (label->is_null()) display_null = true;
    else if (label->is_string()) display = label->as_string();
  }
  bool append_blank = false;
  bool append_display = false;
  if (!display_undefined && !(display.has_value() && display->empty())) {
    if (display_null) {
      const Json* spec_name = spec.find("name");
      if (!(spec_name != nullptr && spec_name->is_null())) append_blank = true;
    } else if (display.has_value() && *display != name) {
      append_display = true;
    }
  }
  const Json* registered = spec.find("registered");
  const Json* is_default = spec.find("isDefault");
  const Json* current = spec.find("current");
  const Json* actionable = spec.find("actionable");
  const auto call_t = []() -> void { throw type_error("t is not a function"); };
  if (!has_profile) call_t();
  if (profile->is_null()) throw type_error("Cannot read properties of null (reading 'models')");
  if (profile->is_object()) {
    const Json* models = profile->find("models");
    if (models != nullptr && models->is_array()) {
      (void)count_models(*profile);
      call_t();
    }
    const Json* key = profile->find("apiKeyEnv");
    if (key != nullptr && key->is_string() && !trim_ws(key->as_string()).empty()) call_t();
  }
  if (!truthy(registered)) call_t();
  if (truthy(is_default)) call_t();
  if (truthy(current)) call_t();
  static thread_local std::string storage;
  storage.clear();
  storage.append("  ").append(name);
  if (append_blank) storage.append(" · ");
  else if (append_display) storage.append(" · ").append(*display);
  return RowFast{storage, false, truthy(actionable)};
}
[[nodiscard]] RowFast providerSectionRowFast(std::string_view title) {
  return RowFast{title, true, false};
}
[[nodiscard]] cppan::Result<double> declaredModelCount(const cppan::Json& profile) {
  try {
    return declaredModelCountFast(profile);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<cppan::Json> modelProviderRow(const cppan::Json& spec, const cppan::Json& t) {
  try {
    const RowFast result = modelProviderRowFast(spec, t);
    return row(std::string(result.text), result.bold, result.selectable);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<cppan::Json> providerSectionRow(std::string_view title) {
  const RowFast result = providerSectionRowFast(title);
  return row(std::string(result.text), result.bold, result.selectable);
}
}  // namespace provider_view
