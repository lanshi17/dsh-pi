// Port of src.terminal.chat.session.side-question (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module side_question;
namespace side_question {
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
[[nodiscard]] bool blank_trim(std::string_view text) {
  std::size_t index = 0;
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) return false;
    if (!is_ws(*cp)) return false;
    index = next;
  }
  return true;
}
[[nodiscard]] std::string collapse_ws(std::string_view text) {
  std::string out;
  bool pending_space = false;
  std::size_t index = 0;
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) {
      if (pending_space && !out.empty()) out.push_back(' ');
      pending_space = false;
      out.push_back(text[index]);
      ++index;
      continue;
    }
    if (is_ws(*cp)) {
      pending_space = !out.empty();
    } else {
      if (pending_space && !out.empty()) out.push_back(' ');
      pending_space = false;
      out.append(text.substr(index, next - index));
    }
    index = next;
  }
  return out;
}
[[nodiscard]] std::size_t utf16_length(std::string_view text) {
  std::size_t units = 0;
  std::size_t index = 0;
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { ++units; ++index; continue; }
    units += *cp > 0xFFFF ? 2 : 1;
    index = next;
  }
  return units;
}
[[nodiscard]] const Json* field(const Json* value, std::string_view name) {
  return value != nullptr && value->is_object() ? value->find(name) : nullptr;
}
[[nodiscard]] std::vector<std::string> event_texts(const Json& event) {
  const Json* type = field(&event, "type");
  if (type == nullptr || !type->is_string()) return {};
  const std::string kind = type->as_string();
  if (kind != "user/message" && kind != "assistant/message") return {};
  const Json* data = field(&event, "data");
  if (data == nullptr || !data->is_object()) return {};
  const Json* message = kind == "user/message" ? data : field(data, "message");
  if (message == nullptr || !message->is_object()) return {};
  const Json* content = field(message, "content");
  if (content == nullptr || !content->is_array()) return {};
  std::vector<std::string> texts;
  for (const Json& part : content->as_array()) {
    if (!part.is_object()) continue;
    const Json* part_type = part.find("type");
    if (part_type == nullptr || !part_type->is_string() || part_type->as_string() != "text") continue;
    const Json* text = part.find("text");
    if (text == nullptr || !text->is_string() || blank_trim(text->as_string())) continue;
    texts.push_back(text->as_string());
  }
  return texts;
}
[[nodiscard]] double max_chars_value(const Json& value) {
  if (value.is_null()) return 0.0;
  if (value.is_number()) return value.as_number();
  if (value.is_bool()) return value.as_bool() ? 1.0 : 0.0;
  if (value.is_string()) return std::numeric_limits<double>::quiet_NaN();
  return std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> recentConversation(const cppan::Json& events, const cppan::Json& maxChars) {
  if (!events.is_array()) return cppan::unexpected(type_error("events is not iterable"));
  std::vector<std::string> lines;
  for (const Json& event : events.as_array()) {
    if (!event.is_object()) {
      return cppan::unexpected(type_error(event.is_null() ? "Cannot read properties of null (reading 'type')"
                                                          : "Cannot read properties of undefined (reading 'type')"));
    }
    const Json* type = event.find("type");
    if (type == nullptr || !type->is_string()) continue;
    const std::string kind = type->as_string();
    std::string speaker;
    if (kind == "user/message") {
      const Json* data = event.find("data");
      const Json* source = field(data, "source");
      const Json* source_kind = field(source, "kind");
      if (source_kind == nullptr || !source_kind->is_string() || source_kind->as_string() != "user") continue;
      speaker = "You";
    } else if (kind == "assistant/message") {
      speaker = "Assistant";
    } else {
      continue;
    }
    for (const std::string& text : event_texts(event)) {
      const std::string collapsed = collapse_ws(text);
      if (!collapsed.empty()) lines.push_back(speaker + ": " + collapsed);
    }
  }
  const double limit = max_chars_value(maxChars);
  std::string kept;
  for (std::size_t index = lines.size(); index-- > 0;) {
    const std::string& line = lines[index];
    const std::string next = kept.empty() ? line : line + "\n" + kept;
    if (static_cast<double>(utf16_length(next)) > limit) break;
    kept = next;
  }
  return kept;
}
[[nodiscard]] cppan::Result<std::string> buildSideQuestionPrompt(std::string_view conversation,
                                                              std::string_view question) {
  if (conversation.empty()) {
    return "Side question (no conversation context yet):\n\n" + std::string(question);
  }
  return "Conversation so far (most recent last):\n\n" + std::string(conversation) +
         "\n\nSide question:\n\n" + std::string(question);
}
}  // namespace side_question
