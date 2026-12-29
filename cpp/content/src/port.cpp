// Port of src.terminal.components.transcript.content (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module content;
namespace content {
namespace {
using cppan::Json;
[[nodiscard]] bool is_js_whitespace(std::uint32_t cp) {
  switch (cp) {
    case 0x09: case 0x0A: case 0x0B: case 0x0C: case 0x0D: case 0x20: case 0xA0:
    case 0x1680: case 0x2028: case 0x2029: case 0x202F: case 0x205F: case 0x3000: case 0xFEFF:
      return true;
    default: return cp >= 0x2000 && cp <= 0x200A;
  }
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
[[nodiscard]] std::string_view trim_start(std::string_view text) {
  std::size_t index = 0;
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_js_whitespace(*cp)) break;
    index = next;
  }
  return text.substr(index);
}
[[nodiscard]] bool is_attachment_context(std::string_view text) {
  const std::string_view s = trim_start(text);
  constexpr std::string_view prefix = "<attachment id=\"";
  if (!s.starts_with(prefix)) return false;
  std::size_t pos = prefix.size();
  const std::size_t digits = pos;
  while (pos < s.size() && s[pos] >= '0' && s[pos] <= '9') ++pos;
  if (pos == digits) return false;
  constexpr std::string_view middle = "\" type=\"";
  if (!s.substr(pos).starts_with(middle)) return false;
  pos += middle.size();
  const std::string_view tail = s.substr(pos);
  for (const std::string_view kind : {"paste", "image", "code", "file"}) {
    if (!tail.starts_with(kind)) continue;
    std::string_view rest = tail.substr(kind.size());
    if (!rest.starts_with('"')) return false;
    rest.remove_prefix(1);
    if (rest.empty()) return false;
    if (rest.front() == '>') return true;
    std::size_t next = 0;
    const auto cp = decode_utf8(rest, next);
    return cp.has_value() && is_js_whitespace(*cp);
  }
  return false;
}
[[nodiscard]] bool ascii_digit(char value) { return value >= '0' && value <= '9'; }
[[nodiscard]] std::string replace_markers(std::string_view text, bool missing) {
  std::string out;
  out.reserve(text.size());
  std::size_t index = 0;
  while (index < text.size()) {
    if (text[index] != '[') { out.push_back(text[index++]); continue; }
    std::size_t pos = index + 1;
    std::string_view kind;
    for (const std::string_view candidate : {"paste", "image", "file", "code"}) {
      if ((missing || candidate == "paste" || candidate == "image") &&
          text.substr(pos).starts_with(candidate)) {
        kind = candidate;
        pos += candidate.size();
        break;
      }
    }
    if (kind.empty() || !text.substr(pos).starts_with(" #")) {
      out.push_back(text[index++]);
      continue;
    }
    pos += 2;
    const std::size_t id_start = pos;
    while (pos < text.size() && ascii_digit(text[pos])) ++pos;
    if (pos == id_start) { out.push_back(text[index++]); continue; }
    const std::string_view id = text.substr(id_start, pos - id_start);
    if (missing) {
      constexpr std::string_view suffix = " — attachment missing]";
      if (!text.substr(pos).starts_with(suffix)) { out.push_back(text[index++]); continue; }
      out += '['; out += kind; out += " #"; out += id; out += " — missing]";
      index = pos + suffix.size();
      continue;
    }
    constexpr std::string_view middle = " — attachment ";
    if (!text.substr(pos).starts_with(middle)) { out.push_back(text[index++]); continue; }
    pos += middle.size();
    const std::size_t count_start = pos;
    while (pos < text.size() && ascii_digit(text[pos])) ++pos;
    if (pos == count_start || pos >= text.size() || text[pos] != ']') {
      out.push_back(text[index++]);
      continue;
    }
    out += '['; out += kind; out += " #"; out += id; out.push_back(']');
    index = pos + 1;
  }
  return out;
}
[[nodiscard]] std::string value_text(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_string()) return value->as_string();
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_integer()) return std::to_string(value->as_int());
  return "[object Object]";
}
[[nodiscard]] const Json* field(const Json& block, std::string_view name) {
  return block.is_object() ? block.find(name) : nullptr;
}
[[nodiscard]] bool block_is(const Json& block, std::string_view type) {
  const Json* value = field(block, "type");
  return value != nullptr && value->is_string() && value->as_string() == type;
}
[[nodiscard]] std::string content_text_array(const Json::Array& blocks) {
  std::string out;
  for (const Json& block : blocks) {
    if (block_is(block, "reasoning")) continue;
    if (block_is(block, "text")) {
      const Json* text = field(block, "text");
      if (text != nullptr && text->is_string()) out += text->as_string();
      continue;
    }
    if (block_is(block, "tool-call")) {
      out += value_text(field(block, "name"));
      out.push_back('(');
      out += value_text(field(block, "arguments"));
      out.push_back(')');
      continue;
    }
    const Json* raw = field(block, "type");
    out.push_back('[');
    out += raw != nullptr && raw->is_string() ? raw->as_string() : std::string("content");
    out.push_back(']');
  }
  return out;
}
[[nodiscard]] bool strict_json_syntax(std::string_view raw) {
  bool in_string = false;
  bool escaped = false;
  for (const char ch : raw) {
    const unsigned char byte = static_cast<unsigned char>(ch);
    if (in_string) {
      if (escaped) { escaped = false; continue; }
      if (ch == '\\') { escaped = true; continue; }
      if (ch == '"') { in_string = false; continue; }
      if (byte < 0x20) return false;
    } else if (ch == '"') {
      in_string = true;
    } else if (ch == 'N' || ch == 'I') {
      return false;
    }
  }
  return !in_string;
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
[[nodiscard]] Json parsed_arguments(std::string_view raw, const Json* value, bool valid) {
  Json::Object result;
  result.emplace_back("value", value != nullptr ? *value : Json::string(std::string(raw)));
  result.emplace_back("valid", Json::boolean(valid));
  return Json::object(std::move(result));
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
}  // namespace
[[nodiscard]] cppan::Result<std::string> contentText(const cppan::Json& content) {
  if (!content.is_array()) return cppan::unexpected(type_error("content is not iterable"));
  for (const Json& block : content.as_array()) {
    if (block.is_null()) return cppan::unexpected(type_error("cannot read properties of null"));
  }
  return content_text_array(content.as_array());
}
[[nodiscard]] cppan::Result<bool> isAttachmentContextText(std::string_view text) {
  return is_attachment_context(text);
}
[[nodiscard]] cppan::Result<cppan::Json> withoutAttachmentContext(const cppan::Json& content) {
  if (!content.is_array()) return cppan::unexpected(type_error("content.filter is not a function"));
  Json::Array kept;
  for (const Json& block : content.as_array()) {
    if (block.is_null()) return cppan::unexpected(type_error("cannot read properties of null"));
    if (block_is(block, "text")) {
      const Json* text = field(block, "text");
      if (text != nullptr && text->is_string() && is_attachment_context(text->as_string())) continue;
    }
    kept.push_back(block);
  }
  return Json::array(std::move(kept));
}
[[nodiscard]] cppan::Result<std::string> transcriptUserText(const cppan::Json& content) {
  if (content.is_string()) return std::string{}; if (!content.is_array()) return cppan::unexpected(type_error("content is not iterable"));
  std::string joined; bool first = true;
  for (const Json& block : content.as_array()) {
    if (block.is_null()) return cppan::unexpected(type_error("cannot read properties of null"));
    if (!block_is(block, "text")) continue;
    const Json* text = field(block, "text");
    if (text == nullptr || !text->is_string()) return cppan::unexpected(type_error("block.text is not a string"));
    if (is_attachment_context(text->as_string())) continue;
    if (!first) joined += "\n\n";
    joined += text->as_string();
    first = false;
  }
  return replace_markers(replace_markers(joined, false), true);
}
[[nodiscard]] cppan::Result<std::string> assistantText(const cppan::Json& content) {
  if (!content.is_array()) return cppan::unexpected(type_error("content.filter is not a function"));
  Json::Array filtered;
  for (const Json& block : content.as_array()) {
    if (block.is_null()) return cppan::unexpected(type_error("cannot read properties of null"));
    if (!block_is(block, "tool-call")) filtered.push_back(block);
  }
  return content_text_array(filtered);
}
[[nodiscard]] cppan::Result<cppan::Json> parseArguments(std::string_view raw) {
  if (!strict_json_syntax(raw)) return parsed_arguments(raw, nullptr, false);
  try {
    const Json parsed = js_numbers(cppan::parse(raw));
    return parsed_arguments(raw, &parsed, true);
  } catch (const cppan::JsonError&) {
    return parsed_arguments(raw, nullptr, false);
  }
}
[[nodiscard]] std::string_view contentTextFast(const cppan::Json& content) { if (content.is_array() && content.as_array().empty()) return ""; static thread_local std::string storage; auto built = contentText(content); if (!built.has_value()) throw built.error(); storage = std::move(*built); return storage; }
[[nodiscard]] bool isAttachmentContextTextFast(std::string_view text) { if (text.empty()) return false; auto built = isAttachmentContextText(text); if (!built.has_value()) throw built.error(); return *built; }
[[nodiscard]] const cppan::Json* withoutAttachmentContextFast(const cppan::Json& content) { if (content.is_array() && content.as_array().empty()) { static const cppan::Json value = cppan::Json::array(); return &value; } static thread_local cppan::Json storage; auto built = withoutAttachmentContext(content); if (!built.has_value()) throw built.error(); storage = std::move(*built); return &storage; }
[[nodiscard]] std::string_view transcriptUserTextFast(const cppan::Json& content) { if (content.is_array() && content.as_array().empty()) return ""; static thread_local std::string storage; auto built = transcriptUserText(content); if (!built.has_value()) throw built.error(); storage = std::move(*built); return storage; }
[[nodiscard]] std::string_view assistantTextFast(const cppan::Json& content) { if (content.is_array() && content.as_array().empty()) return ""; static thread_local std::string storage; auto built = assistantText(content); if (!built.has_value()) throw built.error(); storage = std::move(*built); return storage; }
[[nodiscard]] const cppan::Json* parseArgumentsFast(std::string_view raw) { if (raw.empty()) { static const cppan::Json value = cppan::Json::object({{"value", cppan::Json::string("")}, {"valid", cppan::Json::boolean(false)}}); return &value; } static thread_local cppan::Json storage; auto built = parseArguments(raw); if (!built.has_value()) throw built.error(); storage = std::move(*built); return &storage; }
}  // namespace content
