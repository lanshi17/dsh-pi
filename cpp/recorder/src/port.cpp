// Port of src.terminal.chat.automation.recorder (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module recorder;
namespace recorder {
namespace {
using cppan::Json;
[[nodiscard]] std::string number_text(double value) {
  if (!std::isfinite(value)) return "null";
  if (value == 0.0) return "0";
  if (std::trunc(value) == value && std::fabs(value) < 1e21) {
    return std::to_string(static_cast<std::int64_t>(value));
  }
  char buffer[64];
  std::snprintf(buffer, sizeof buffer, "%.15g", value);
  return buffer;
}
[[nodiscard]] std::string json_escape(std::string_view text) {
  static constexpr char hex[] = "0123456789abcdef";
  std::string out = "\"";
  for (const char ch : text) {
    const unsigned char byte = static_cast<unsigned char>(ch);
    switch (ch) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (byte < 0x20) {
          out += "\\u00";
          out.push_back(hex[(byte >> 4) & 0xF]);
          out.push_back(hex[byte & 0xF]);
        } else {
          out.push_back(ch);
        }
        break;
    }
  }
  out.push_back('"');
  return out;
}
[[nodiscard]] std::string value_json(const Json& value) {
  if (value.is_null()) return json_escape("");
  if (value.is_string()) return json_escape(value.as_string());
  if (value.is_bool()) return value.as_bool() ? "true" : "false";
  if (value.is_number()) {
    const double number = value.as_number();
    return std::isfinite(number) ? number_text(number) : "null";
  }
  if (value.is_array()) {
    std::string out = "[";
    bool first = true;
    for (const Json& item : value.as_array()) {
      if (!first) out += ",";
      first = false;
      out += value_json(item);
    }
    return out + "]";
  }
  std::string out = "{";
  bool first = true;
  for (const auto& [key, item] : value.as_object()) {
    if (!first) out += ",";
    first = false;
    out += json_escape(key) + ":" + value_json(item);
  }
  return out + "}";
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> castHeader(double columns, double rows, const cppan::Json& shell,
                                                    const cppan::Json& term, double timestamp) {
  const double stamp = std::floor(timestamp / 1000.0);
  return "{\"version\":2,\"width\":" + number_text(columns) + ",\"height\":" + number_text(rows) +
         ",\"timestamp\":" + number_text(stamp) + ",\"env\":{\"SHELL\":" + value_json(shell) +
         ",\"TERM\":" + value_json(term) + "}}\n";
}
[[nodiscard]] cppan::Result<std::string> castEvent(double seconds, std::string_view data) {
  return "[" + number_text(seconds) + ",\"o\"," + json_escape(data) + "]\n";
}
}  // namespace recorder
