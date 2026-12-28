// Port of src.terminal.chat.settings.ocr-settings (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module ocr_settings;
namespace ocr_settings {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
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
[[nodiscard]] const Json* property(const Json& value, const char* key) {
  if (value.is_null()) {
    std::string message = "Cannot read properties of null (reading '";
    message += key;
    message += "')";
    throw type_error(std::move(message));
  }
  return value.is_object() ? value.find(key) : nullptr;
}
[[nodiscard]] const Json* field(const Json& value, const char* key) {
  return value.is_object() ? value.find(key) : nullptr;
}
[[nodiscard]] bool external_configured(const Json& values, const char* endpoint_key, const char* preset_key) {
  if (js_truthy(field(values, endpoint_key))) return true;
  const Json* preset = field(values, preset_key);
  if (preset != nullptr && preset->is_string() && preset->as_string() == "custom") return false;
  return true;
}
[[nodiscard]] std::string external_label(const Json& values, const char* preset_key, const char* service) {
  const Json* preset = field(values, preset_key);
  if (preset != nullptr && preset->is_string() && preset->as_string() == "custom") return service;
  return std::string(service) + " (" + js_string(preset) + ")";
}
[[nodiscard]] std::string display_inline(std::string_view text) {
  std::string out;
  std::size_t index = 0;
  constexpr const char* HEX = "0123456789abcdef";
  while (index < text.size()) {
    const std::size_t begin = index;
    const auto cp = next_cp(text, index);
    if (!cp.has_value()) break;
    const std::uint32_t value = static_cast<std::uint32_t>(*cp);
    const bool control = value <= 0x09 || (value >= 0x0B && value <= 0x1F) || (value >= 0x7F && value <= 0x9F);
    if (control || value == 0x0A) {
      out += "\\x";
      out.push_back(HEX[(value >> 4) & 0x0F]);
      out.push_back(HEX[value & 0x0F]);
    } else {
      out.append(text.substr(begin, index - begin));
    }
  }
  return out;
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> formatOcrSummary(const cppan::Json& values, bool zh) {
  try {
    const Json* provider = property(values, "ocrProvider");
    if (provider != nullptr && provider->is_string() && provider->as_string() == "off") {
      return zh ? "已关闭" : "off";
    }
    std::string external;
    if (external_configured(values, "ocrMineruEndpoint", "ocrMineruPreset")) {
      external = external_label(values, "ocrMineruPreset", "MinerU");
    }
    if (external_configured(values, "ocrPaddleEndpoint", "ocrPaddlePreset")) {
      const std::string label = external_label(values, "ocrPaddlePreset", "PaddleOCR");
      if (!external.empty()) external += " + ";
      external += label;
    }
    const std::string provider_text = js_string(provider);
    return external.empty() ? provider_text : provider_text + " · " + external;
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<cppan::Json> formatOcrKeyRow(const cppan::Json& spec, std::string_view keyRef, const cppan::Json& info, bool hasStore, bool zh) {
  try {
    std::string label;
    std::string tone;
    if (keyRef.empty()) {
      label = zh ? "无密钥" : "Keyless";
      tone = "dim";
    } else {
      const Json* info_record = info.is_object() ? &info : nullptr;
      const Json* configured = info_record != nullptr ? info_record->find("configured") : nullptr;
      if (js_truthy(configured)) {
        const Json* source = info_record != nullptr ? info_record->find("source") : nullptr;
        const bool file = source != nullptr && source->is_string() && source->as_string() == "file";
        if (zh) label = file ? "已加密" : "环境变量";
        else label = file ? "Encrypted" : "Environment";
        tone = "success";
      } else if (hasStore && !js_truthy(&info)) {
        label = zh ? "不可用" : "Unavailable";
        tone = "warning";
      } else {
        label = zh ? "未配置" : "Not set";
        tone = "warning";
      }
    }
    std::string detail;
    if (!keyRef.empty()) {
      detail = display_inline(keyRef);
    } else {
      const Json* default_env = property(spec, "defaultApiKeyEnv");
      detail = std::string(zh ? "默认" : "default") + " " + js_string(default_env);
    }
    const Json* title = property(spec, "title");
    Json::Object out;
    out.emplace_back("text", Json::string(js_string(title) + " API key  " + label + " · " + detail));
    out.emplace_back("tone", Json::string(tone));
    return Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace ocr_settings
