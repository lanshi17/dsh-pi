// Port of src.terminal.chat.session.status (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <charconv>
#include <functional>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module status;
namespace status {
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
  index += length; return cp;
}
[[nodiscard]] bool has_content(std::string_view text) {
  std::size_t index = 0;
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) return true;
    if (!is_ws(*cp)) return true;
    index = next;
  }
  return false;
}
[[nodiscard]] std::string text_of(const Json* value);
[[nodiscard]] std::string array_text(const Json& value) {
  std::string out;
  for (const Json& item : value.as_array()) {
    if (!out.empty()) out.push_back(',');
    if (!item.is_null()) out += text_of(&item);
  }
  return out;
}
[[nodiscard]] std::string text_of(const Json* value) {
  if (value == nullptr) return "undefined";
  switch (value->kind()) {
    case Json::Kind::Null: return "null";
    case Json::Kind::Bool: return value->as_bool() ? "true" : "false";
    case Json::Kind::Int: return std::to_string(value->as_int());
    case Json::Kind::Real: {
      char buffer[64];
      const auto result = std::to_chars(buffer, buffer + sizeof buffer, value->as_real());
      if (result.ec != std::errc{}) return "NaN";
      return std::string(buffer, result.ptr);
    }
    case Json::Kind::String: return value->as_string();
    case Json::Kind::Array: return array_text(*value);
    case Json::Kind::Object: return "[object Object]";
  }
  return "undefined";
}
[[nodiscard]] const Json* field(const Json* value, std::string_view name) {
  return value != nullptr && value->is_object() ? value->find(name) : nullptr;
}
void field_lines(const Json* fields, std::vector<std::string>& lines) {
  if (fields == nullptr || !fields->is_array()) return;
  for (const Json& item : fields->as_array()) {
    lines.push_back(text_of(field(&item, "label")) + ": " + text_of(field(&item, "value")));
  }
}
[[nodiscard]] std::vector<std::string> split_lines(std::string_view text) {
  std::vector<std::string> lines;
  std::size_t start = 0;
  while (true) {
    const std::size_t newline = text.find('\n', start);
    if (newline == std::string_view::npos) {
      lines.emplace_back(text.substr(start));
      break;
    }
    lines.emplace_back(text.substr(start, newline - start));
    start = newline + 1;
  }
  return lines;
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
}  // namespace
[[nodiscard]] cppan::Result<std::vector<std::string>> statusReportLines(const cppan::Json& report) {
  if (!report.is_object()) return cppan::unexpected(type_error("Cannot read properties of report"));
  const Json* identity = report.find("identity");
  if (identity == nullptr || !identity->is_array()) {
    return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'length')"));
  }
  const Json* context = report.find("context");
  const Json* groups = report.find("groups");
  const Json* system = report.find("systemPrompt");
  const Json* tools = report.find("tools");
  if (context == nullptr || groups == nullptr || system == nullptr || tools == nullptr) {
    return cppan::unexpected(type_error("status report is incomplete"));
  }
  std::vector<std::vector<std::string>> blocks;
  if (!identity->as_array().empty()) {
    std::vector<std::string> block;
    field_lines(identity, block);
    blocks.push_back(std::move(block));
  }
  std::string context_line = text_of(field(context, "label")) + ": " + text_of(field(context, "summary"));
  if (const Json* percent = field(context, "percentText");
      percent != nullptr && !(percent->is_string() && percent->as_string().empty())) {
    context_line += " (" + text_of(percent) + ")";
  }
  blocks.push_back({context_line});
  if (groups->is_array()) {
    for (const Json& group : groups->as_array()) {
      std::vector<std::string> block;
      block.push_back(text_of(field(&group, "heading")));
      field_lines(field(&group, "fields"), block);
      blocks.push_back(std::move(block));
    }
  }
  std::vector<std::string> prompt_block;
  prompt_block.push_back(text_of(field(system, "heading")));
  const std::string prompt_text = text_of(field(system, "text"));
  if (!has_content(prompt_text)) prompt_block.push_back(text_of(field(system, "empty")));
  else for (std::string& line : split_lines(prompt_text)) prompt_block.push_back(std::move(line));
  blocks.push_back(std::move(prompt_block));
  std::vector<std::string> tool_block;
  tool_block.push_back(text_of(field(tools, "heading")));
  const Json* names = field(tools, "names");
  if (names == nullptr || !names->is_array() || names->as_array().empty()) {
    tool_block.push_back(text_of(field(tools, "empty")));
  } else {
    for (const Json& name : names->as_array()) tool_block.push_back(text_of(&name));
  }
  blocks.push_back(std::move(tool_block));
  std::vector<std::string> result;
  for (std::size_t index = 0; index < blocks.size(); ++index) {
    if (index > 0) result.emplace_back("");
    for (std::string& line : blocks[index]) result.push_back(std::move(line));
  }
  return result;
}
void hash_json_value(const cppan::Json& value, std::uint64_t& hash) { auto mix = [&](std::uint64_t part) { hash ^= part + 0x9e3779b97f4a7c15ULL + (hash << 6) + (hash >> 2); }; mix(static_cast<std::uint64_t>(value.kind())); if (value.is_null()) return; if (value.is_bool()) { mix(value.as_bool() ? 1ULL : 0ULL); return; } if (value.is_number()) { mix(std::hash<double>{}(value.as_number())); return; } if (value.is_string()) { mix(std::hash<std::string_view>{}(value.as_string())); return; } if (value.is_array()) { mix(value.as_array().size()); for (const cppan::Json& item : value.as_array()) hash_json_value(item, hash); return; } if (value.is_object()) { mix(value.as_object().size()); for (const auto& [key, item] : value.as_object()) { mix(std::hash<std::string_view>{}(key)); hash_json_value(item, hash); } } }
[[nodiscard]] const std::vector<std::string>* statusReportLinesFast(const cppan::Json& report) { static thread_local std::vector<std::string> storage; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false; std::uint64_t hash = 1469598103934665603ULL; hash_json_value(report, hash); if (valid && cached == hash) return &storage; auto built = statusReportLines(report); if (!built.has_value()) throw built.error(); storage = std::move(*built); cached = hash; valid = true; return &storage; }
}  // namespace status
