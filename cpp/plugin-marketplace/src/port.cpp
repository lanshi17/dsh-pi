// Port of src.terminal.chat.marketplace.plugin-marketplace (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include <cstdint>
#include <cstring>
#include <functional>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module plugin_marketplace;
namespace plugin_marketplace {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] std::optional<char32_t> next_cp(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2
                          : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) { ++index; return static_cast<char32_t>(first); }
  char32_t cp = length == 1 ? static_cast<char32_t>(first)
              : static_cast<char32_t>(first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t off = 0; off < length; ++off) {
    const unsigned char next = static_cast<unsigned char>(text[index + off]);
    if (off > 0 && (next & 0xC0) != 0x80) { ++index; return static_cast<char32_t>(first); }
    if (off > 0) cp = (cp << 6) | static_cast<char32_t>(next & 0x3F);
  }
  index += length;
  return cp;
}
[[nodiscard]] std::size_t utf16_len(std::string_view text) {
  std::size_t units = 0, index = 0;
  while (index < text.size()) {
    const auto cp = next_cp(text, index);
    if (!cp.has_value()) break;
    units += *cp >= 0x10000 ? 2 : 1;
  }
  return units;
}
[[nodiscard]] bool js_truthy(const Json* value) {
  if (value == nullptr || value->is_null()) return false;
  if (value->is_bool()) return value->as_bool();
  if (value->is_number()) return value->as_number() != 0.0 && !std::isnan(value->as_number());
  if (value->is_string()) return !value->as_string().empty();
  return true;
}
[[nodiscard]] std::string js_number(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value < 0 ? "-Infinity" : "Infinity";
  if (value == 0.0) return "0";
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof(buffer), value);
  if (result.ec == std::errc()) return std::string(buffer, result.ptr);
  return "NaN";
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_string()) return value->as_string();
  if (value->is_number()) return js_number(value->as_number());
  if (value->is_array()) {
    std::string out;
    for (std::size_t i = 0; i < value->as_array().size(); ++i) {
      if (i != 0) out.push_back(',');
      const Json& item = value->as_array()[i];
      if (item.is_null()) continue;
      out += js_string(&item);
    }
    return out;
  }
  return "[object Object]";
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
[[nodiscard]] const Json* field(const Json& value, const char* key) {
  return value.is_object() ? value.find(key) : nullptr;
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
[[nodiscard]] std::string nested_localized(const Json& state, const char* container, const char* lang) {
  std::string read_error;
  read_error += "Cannot read properties of ";
  if (state.is_null()) {
    read_error = "Cannot read properties of null (reading '";
    read_error += container;
    read_error += "')";
    throw type_error(std::move(read_error));
  }
  const Json* container_ptr = field(state, container);
  if (container_ptr == nullptr) {
    std::string message = "Cannot read properties of undefined (reading '";
    message += lang;
    message += "')";
    throw type_error(std::move(message));
  }
  if (container_ptr->is_null()) {
    std::string message = "Cannot read properties of null (reading '";
    message += lang;
    message += "')";
    throw type_error(std::move(message));
  }
  const Json* value = field(*container_ptr, lang);
  return js_string(value);
}
[[nodiscard]] Json id_value(const Json& state) {
  const Json* id = field(state, "id");
  if (id == nullptr) return opaque_undefined();
  return js_numbers(*id);
}
[[nodiscard]] Json section_row(const std::string& title) {
  Json::Object row;
  row.emplace_back("text", Json::string(title));
  row.emplace_back("bold", Json::boolean(true));
  row.emplace_back("selectable", Json::boolean(false));
  return Json::object(std::move(row));
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> pluginMarketplaceView(const cppan::Json& states, const cppan::Json& packages, bool zh, bool bridgeAvailable) {
  try {
    const auto t = [&](const char* en, const char* cn) -> std::string { return zh ? cn : en; };
    Json::Array rows;
    Json::Array plugin_ids;
    const auto push = [&](Json row, Json id = opaque_undefined()) {
      rows.push_back(std::move(row));
      plugin_ids.push_back(std::move(id));
    };
    push(section_row(t("Built-in plugins · installed · enabled by default", "内置插件 · 已安装 · 默认启用")));
    if (!bridgeAvailable) {
      Json::Object row;
      row.emplace_back("text", Json::string(t("  Built-in plugin controls are unavailable in this profile.", "  当前配置无法读取内置插件状态。")));
      row.emplace_back("tone", Json::string("warning"));
      row.emplace_back("selectable", Json::boolean(false));
      push(Json::object(std::move(row)));
    }
    std::vector<const Json*> state_items;
    std::vector<std::string> string_chars;
    if (states.is_array()) {
      for (const Json& item : states.as_array()) state_items.push_back(&item);
    } else if (states.is_string()) {
      std::string_view text = states.as_string();
      std::size_t index = 0;
      while (index < text.size()) {
        const std::size_t begin = index;
        const auto cp = next_cp(text, index);
        if (!cp.has_value()) break;
        (void)cp;
        string_chars.emplace_back(text.substr(begin, index - begin));
      }
    } else {
      return cppan::unexpected(type_error("states is not iterable"));
    }
    const auto handle_state = [&](const Json& state) {
      const std::string title = nested_localized(state, "title", zh ? "zh" : "en");
      const std::string description = nested_localized(state, "description", zh ? "zh" : "en");
      const Json* enabled = field(state, "enabled");
      const Json* active = field(state, "active");
      const bool enabled_bool = js_truthy(enabled);
      const bool same = strict_equal(enabled, active);
      const std::string status = enabled_bool ? t("enabled", "已启用") : t("disabled", "未启用");
      const std::string pending = same ? "" : " · " + t("restart to apply", "重启后生效");
      Json::Object row;
      row.emplace_back("text", Json::string(std::string(enabled_bool ? "●" : "○") + " " + title + " · " +
                                              t("installed", "已安装") + " · " + status + pending));
      Json tone;
      if (!same) tone = Json::string("warning");
      else if (enabled_bool) tone = opaque_undefined();
      else tone = Json::string("dim");
      row.emplace_back("tone", std::move(tone));
      row.emplace_back("selectable", Json::boolean(bridgeAvailable));
      push(Json::object(std::move(row)), id_value(state));
      Json::Object desc_row;
      desc_row.emplace_back("text", Json::string("    " + description));
      desc_row.emplace_back("tone", Json::string("dim"));
      desc_row.emplace_back("selectable", Json::boolean(false));
      push(Json::object(std::move(desc_row)));
    };
    for (const Json* item : state_items) handle_state(*item);
    for (const std::string& ch : string_chars) {
      const Json primitive = Json::string(ch);
      handle_state(primitive);
    }
    {
      Json::Object row;
      row.emplace_back("text", Json::string(""));
      row.emplace_back("selectable", Json::boolean(false));
      push(Json::object(std::move(row)));
    }
    push(section_row(t("Profile bundles", "配置包")));
    if (packages.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'dependencies')"));
    const Json* dependencies = field(packages, "dependencies");
    if (dependencies == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'length')"));
    if (dependencies->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
    bool zero = false;
    if (dependencies->is_array()) zero = dependencies->as_array().empty();
    else if (dependencies->is_string()) zero = utf16_len(dependencies->as_string()) == 0;
    if (zero) {
      Json::Object row;
      row.emplace_back("text", Json::string(t("  none declared", "  未声明")));
      row.emplace_back("tone", Json::string("dim"));
      row.emplace_back("selectable", Json::boolean(false));
      push(Json::object(std::move(row)));
    } else if (dependencies->is_array()) {
      for (const Json& dependency : dependencies->as_array()) {
        if (dependency.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'name')"));
        const std::string name = js_string(field(dependency, "name"));
        const std::string version = js_string(field(dependency, "version"));
        Json::Object row;
        row.emplace_back("text", Json::string("  " + name + "  " + version));
        row.emplace_back("selectable", Json::boolean(false));
        push(Json::object(std::move(row)));
      }
    } else if (dependencies->is_string()) {
      const std::string& text = dependencies->as_string();
      std::size_t index = 0;
      while (index < text.size()) {
        const std::size_t begin = index;
        const auto cp = next_cp(text, index);
        if (!cp.has_value()) break;
        (void)cp;
        (void)begin;
        const std::string name = js_string(nullptr);
        const std::string version = js_string(nullptr);
        Json::Object row;
        row.emplace_back("text", Json::string("  " + name + "  " + version));
        row.emplace_back("selectable", Json::boolean(false));
        push(Json::object(std::move(row)));
      }
    } else {
      return cppan::unexpected(type_error("packages.dependencies is not iterable"));
    }
    {
      Json::Object row;
      row.emplace_back("text", Json::string(t(
          "Use /marketplace search|install|remove for external packages; Enter toggles a built-in plugin.",
          "外部包使用 /marketplace search|install|remove；Enter 切换内置插件。")));
      row.emplace_back("tone", Json::string("dim"));
      row.emplace_back("selectable", Json::boolean(false));
      push(Json::object(std::move(row)));
    }
    Json::Object out;
    out.emplace_back("rows", Json::array(std::move(rows)));
    out.emplace_back("pluginIds", Json::array(std::move(plugin_ids)));
    return Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
void hash_json_value(const cppan::Json& value, std::uint64_t& hash) {
  auto mix = [&](std::uint64_t part) { hash ^= part + 0x9e3779b97f4a7c15ULL + (hash << 6) + (hash >> 2); };
  mix(static_cast<std::uint64_t>(value.kind()));
  if (value.is_null()) return;
  if (value.is_bool()) { mix(value.as_bool() ? 1ULL : 0ULL); return; }
  if (value.is_number()) { const double number = value.as_number(); std::uint64_t bits = 0; std::memcpy(&bits, &number, sizeof(bits)); mix(bits); return; }
  if (value.is_string()) { mix(std::hash<std::string_view>{}(value.as_string())); return; }
  if (value.is_array()) { mix(value.as_array().size()); for (const cppan::Json& item : value.as_array()) hash_json_value(item, hash); return; }
  if (value.is_object()) { mix(value.as_object().size()); for (const auto& [key, item] : value.as_object()) { mix(std::hash<std::string_view>{}(key)); hash_json_value(item, hash); } }
}
[[nodiscard]] const cppan::Json* pluginMarketplaceViewFast(const cppan::Json& states, const cppan::Json& packages,
                                                              bool zh, bool bridgeAvailable) {
  static thread_local cppan::Json storage;
  static thread_local std::uint64_t cached_hash = 0;
  static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL;
  hash_json_value(states, hash); hash_json_value(packages, hash);
  hash ^= zh ? 0x9e3779b97f4a7c15ULL : 0ULL; hash *= 1099511628211ULL;
  hash ^= bridgeAvailable ? 0x517cc1b727220a95ULL : 0ULL; hash *= 1099511628211ULL;
  if (cached && cached_hash == hash) return &storage;
  auto built = pluginMarketplaceView(states, packages, zh, bridgeAvailable);
  if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true;
  return &storage;
}
}  // namespace plugin_marketplace
