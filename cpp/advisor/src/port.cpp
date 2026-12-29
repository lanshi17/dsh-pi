// Port of src.tools.advisor (ts) as a C++20 module implementation unit; targets C++23.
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
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module advisor;
namespace advisor {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] const Json* get(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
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
[[nodiscard]] std::size_t skip_ws(std::string_view text, std::size_t index) {
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_ws(*cp)) break;
    index = next;
  }
  return index;
}
[[nodiscard]] std::string trim_ws(std::string_view text) {
  const std::size_t start = skip_ws(text, 0);
  std::size_t cursor = start;
  std::size_t end = start;
  while (cursor < text.size()) {
    std::size_t next = cursor;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { end = text.size(); break; }
    if (!is_ws(*cp)) end = next;
    cursor = next;
  }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] std::string collapse(std::string_view text) {
  std::string out;
  std::size_t index = 0;
  bool in_space = false;
  while (index < text.size()) {
    const std::size_t begin = index;
    const auto cp = decode_utf8(text, index);
    if (!cp.has_value()) { out.push_back(text[begin]); ++index; in_space = false; continue; }
    if (is_ws(*cp)) {
      if (!in_space) { out.push_back(' '); in_space = true; }
      continue;
    }
    in_space = false;
    out.append(text, begin, index - begin);
  }
  return trim_ws(out);
}
[[nodiscard]] std::size_t utf16_length(std::string_view text) {
  std::size_t units = 0;
  std::size_t index = 0;
  while (index < text.size()) {
    const auto cp = decode_utf8(text, index);
    if (!cp.has_value()) { ++units; ++index; continue; }
    units += *cp > 0xFFFF ? 2 : 1;
  }
  return units;
}
[[nodiscard]] std::string prefix_utf16(std::string_view text, std::size_t limit) {
  std::size_t cursor = 0;
  std::size_t consumed = 0;
  std::size_t end_byte = 0;
  while (cursor < text.size()) {
    const std::size_t begin = cursor;
    std::size_t next = begin;
    const auto cp = decode_utf8(text, next);
    const std::size_t width = !cp.has_value() ? 1 : (*cp > 0xFFFF ? 2 : 1);
    if (!cp.has_value()) next = begin + 1;
    if (consumed + width > limit) break;
    consumed += width;
    cursor = next;
    end_byte = cursor;
  }
  return std::string(text.substr(0, end_byte));
}
[[nodiscard]] std::string prefix_codepoints(std::string_view text, std::size_t count) {
  std::size_t cursor = 0;
  std::size_t taken = 0;
  std::size_t end_byte = 0;
  while (cursor < text.size() && taken < count) {
    const std::size_t begin = cursor;
    std::size_t next = begin;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) next = begin + 1;
    cursor = next;
    end_byte = cursor;
    ++taken;
  }
  return std::string(text.substr(0, end_byte));
}
[[nodiscard]] std::size_t codepoint_count(std::string_view text) {
  std::size_t count = 0;
  std::size_t cursor = 0;
  while (cursor < text.size()) {
    const std::size_t begin = cursor;
    const auto cp = decode_utf8(text, cursor);
    if (!cp.has_value()) cursor = begin + 1;
    ++count;
  }
  return count;
}
[[nodiscard]] std::string js_number(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value > 0 ? "Infinity" : "-Infinity";
  if (value == 0.0) return "0";
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof(buffer), value);
  if (result.ec == std::errc()) return std::string(buffer, result.ptr);
  return "NaN";
}
[[nodiscard]] std::string js_value_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_string()) return value->as_string();
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_integer()) return std::to_string(value->as_int());
  if (value->is_number()) return js_number(value->as_number());
  if (value->is_array()) {
    std::string out;
    bool first = true;
    for (const Json& item : value->as_array()) {
      if (!first) out.push_back(',');
      first = false;
      if (item.is_null()) continue;
      out += js_value_string(&item);
    }
    return out;
  }
  return "[object Object]";
}
[[nodiscard]] std::string speaker_of(const std::string& type) {
  if (type == "user/message") return "User";
  if (type == "assistant/message") return "Assistant";
  return "Tool result";
}
[[nodiscard]] std::string replace_placeholder(std::string_view value) {
  constexpr std::string_view template_text =
    "Review the turn below. Reply with concrete problems only, or exactly \"No issues\".\n\n{{material}}";
  constexpr std::string_view placeholder = "{{material}}";
  const std::size_t position = template_text.find(placeholder);
  const std::string_view before = template_text.substr(0, position);
  const std::string_view after = template_text.substr(position + placeholder.size());
  std::string out;
  out.append(before);
  for (std::size_t i = 0; i < value.size(); ++i) {
    if (value[i] == '$' && i + 1 < value.size()) {
      const char code = value[i + 1];
      if (code == '$') { out.push_back('$'); ++i; continue; }
      if (code == '&') { out.append(placeholder); ++i; continue; }
      if (code == '`') { out.append(before); ++i; continue; }
      if (code == '\'') { out.append(after); ++i; continue; }
    }
    out.push_back(value[i]);
  }
  out.append(after);
  return out;
}
[[nodiscard]] bool no_issues_reply(std::string_view trimmed) {
  if (trimmed.size() < 3) return false;
  std::string lower;
  lower.reserve(trimmed.size());
  for (const char ch : trimmed) lower.push_back(ch >= 'A' && ch <= 'Z' ? static_cast<char>(ch + 32) : ch);
  if (!lower.starts_with("no ")) return false;
  const std::string_view rest = std::string_view(lower).substr(3);
  static constexpr std::string_view words[] = {"issue", "issues", "problem", "problems", "concern", "concerns"};
  for (const std::string_view word : words) {
    if (!rest.starts_with(word)) continue;
    const std::string_view tail = rest.substr(word.size());
    if (tail.empty()) return true;
    if (tail.size() == 1 && (tail[0] == '.' || tail[0] == '!')) return true;
  }
  return false;
}
[[nodiscard]] std::string strip_code_fences(std::string_view text) {
  std::size_t start = 0;
  std::size_t end = text.size();
  if (end - start >= 3 && text.substr(start, 3) == "```") {
    start += 3;
    while (start < end) {
      const char ch = text[start];
      if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) ++start;
      else break;
    }
    start = skip_ws(text, start);
  }
  if (end - start >= 3 && text.substr(end - 3, 3) == "```") end -= 3;
  return trim_ws(text.substr(start, end - start));
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> reviewMaterial(const cppan::Json& events) {
  if (events.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
  }
  if (!events.is_array()) return std::string();
  const Json::Array& items = events.as_array();
  long long start = -1;
  for (std::size_t offset = 0; offset < items.size(); ++offset) {
    const std::size_t index = items.size() - 1 - offset;
    const Json& event = items[index];
    if (event.is_null()) continue;
    const Json* type = get(event, "type");
    if (type != nullptr && type->is_string() && type->as_string() == "turn/start") {
      start = static_cast<long long>(index);
      break;
    }
  }
  const std::size_t slice_start = start < 0 ? 0 : static_cast<std::size_t>(start + 1);
  std::vector<std::string> lines;
  for (std::size_t i = slice_start; i < items.size(); ++i) {
    const Json& event = items[i];
    if (event.is_null()) {
      return cppan::unexpected(type_error("Cannot read properties of null (reading 'type')"));
    }
    const Json* type_ptr = get(event, "type");
    const std::string type = type_ptr != nullptr && type_ptr->is_string() ? type_ptr->as_string() : "";
    if (type != "user/message" && type != "assistant/message" && type != "tool/result") continue;
    const Json* data = get(event, "data");
    const Json* message = nullptr;
    if (type == "user/message") {
      if (data == nullptr || data->is_null()) {
        return cppan::unexpected(type_error("Cannot read properties of null (reading 'content')"));
      }
      message = data;
    } else {
      if (data == nullptr || data->is_null()) {
        return cppan::unexpected(type_error("Cannot read properties of null (reading 'message')"));
      }
      message = get(*data, "message");
    }
    if (message == nullptr || message->is_null()) {
      return cppan::unexpected(type_error("Cannot read properties of null (reading 'content')"));
    }
    const Json* content = get(*message, "content");
    if (content == nullptr || !content->is_array()) {
      return cppan::unexpected(type_error("message.content is not iterable"));
    }
    for (const Json& block : content->as_array()) {
      if (block.is_null()) {
        return cppan::unexpected(type_error("Cannot read properties of null (reading 'type')"));
      }
      const Json* block_type = get(block, "type");
      if (block_type == nullptr || !block_type->is_string()) continue;
      if (block_type->as_string() == "text") {
        const Json* text_value = get(block, "text");
        const std::string text = collapse(js_value_string(text_value));
        if (!text.empty()) lines.push_back(speaker_of(type) + ": " + text);
        continue;
      }
      if (type == "assistant/message" && block_type->as_string() == "tool-call") {
        lines.push_back("Tool call " + js_value_string(get(block, "name")) + ": " +
                        collapse(js_value_string(get(block, "arguments"))));
      }
    }
  }
  std::string material;
  for (std::size_t i = 0; i < lines.size(); ++i) {
    if (i != 0) material.push_back('\n');
    material += lines[i];
  }
  if (utf16_length(material) > 6000) {
    material = prefix_utf16(material, 6000) + "\n… (truncated)";
  }
  return material;
}
[[nodiscard]] cppan::Result<std::string> buildReviewPrompt(std::string_view material) {
  return replace_placeholder(material);
}
[[nodiscard]] cppan::Result<cppan::Json> parseReview(std::string_view text) {
  const std::string trimmed = strip_code_fences(trim_ws(text));
  if (trimmed.empty()) return opaque_undefined();
  if (no_issues_reply(trimmed)) return opaque_undefined();
  if (codepoint_count(trimmed) <= 1200) return Json::string(trimmed);
  return Json::string(prefix_codepoints(trimmed, 1199) + "…");
}
}  // namespace advisor
