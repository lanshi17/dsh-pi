// Port of src.terminal.chat.composer.prompt-prediction (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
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
module prompt_prediction;
namespace prompt_prediction {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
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
[[nodiscard]] std::string slice_from_utf16(std::string_view text, std::size_t units) {
  std::size_t cursor = 0;
  std::size_t consumed = 0;
  while (cursor < text.size() && consumed < units) {
    const std::size_t begin = cursor;
    const auto cp = decode_utf8(text, cursor);
    if (!cp.has_value()) { cursor = begin + 1; consumed += 1; continue; }
    const std::size_t width = *cp > 0xFFFF ? 2 : 1;
    if (consumed + width > units) break;
    consumed += width;
  }
  return std::string(text.substr(cursor));
}
[[nodiscard]] std::string collapse_ws(std::string_view text) {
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
[[nodiscard]] char ascii_lower(char c) { return c >= 'A' && c <= 'Z' ? static_cast<char>(c + 32) : c; }
[[nodiscard]] bool starts_with_ci(std::string_view text, std::string_view prefix) {
  if (text.size() < prefix.size()) return false;
  for (std::size_t i = 0; i < prefix.size(); ++i) {
    if (ascii_lower(text[i]) != ascii_lower(prefix[i])) return false;
  }
  return true;
}
[[nodiscard]] std::optional<std::size_t> label_tail(std::string_view text, std::size_t pos) {
  pos = skip_ws(text, pos);
  if (pos >= text.size()) return std::nullopt;
  if (text[pos] == ':') {
    return skip_ws(text, pos + 1);
  }
  if (text.size() - pos >= 3 && static_cast<unsigned char>(text[pos]) == 0xEF &&
      static_cast<unsigned char>(text[pos + 1]) == 0xBC &&
      static_cast<unsigned char>(text[pos + 2]) == 0x9A) {
    return skip_ws(text, pos + 3);
  }
  return std::nullopt;
}
[[nodiscard]] std::string strip_leading_label(std::string_view text) {
  static constexpr std::string_view ascii_words[] = {"you", "user", "next", "prompt"};
  for (const std::string_view word : ascii_words) {
    if (!starts_with_ci(text, word)) continue;
    const auto tail = label_tail(text, word.size());
    if (tail.has_value()) return std::string(text.substr(*tail));
  }
  if (starts_with_ci(text, "follow")) {
    std::size_t pos = 6;
    if (pos < text.size() && (text[pos] == '-' || text[pos] == ' ')) ++pos;
    if (starts_with_ci(text.substr(pos), "up")) {
      const auto tail = label_tail(text, pos + 2);
      if (tail.has_value()) return std::string(text.substr(*tail));
    }
  }
  static constexpr std::string_view cjk_words[] = {"用户", "建议", "下一句"};
  for (const std::string_view word : cjk_words) {
    if (!text.starts_with(word)) continue;
    const auto tail = label_tail(text, word.size());
    if (tail.has_value()) return std::string(text.substr(*tail));
  }
  return std::string(text);
}
[[nodiscard]] std::string strip_leading_bullet(std::string_view text) {
  std::size_t pos = 0;
  bool marker = false;
  if (text.starts_with("-") || text.starts_with("*") || text.starts_with(">")) {
    pos = 1;
    marker = true;
  } else if (text.starts_with("•")) {
    pos = 3;
    marker = true;
  }
  if (marker) {
    const std::size_t after = skip_ws(text, pos);
    if (after == pos) marker = false;
    else pos = after;
  }
  if (!marker && !text.empty() && text[0] >= '0' && text[0] <= '9') {
    pos = 0;
    while (pos < text.size() && text[pos] >= '0' && text[pos] <= '9') ++pos;
    if (pos < text.size() && (text[pos] == '.' || text[pos] == ')')) {
      ++pos;
      const std::size_t after = skip_ws(text, pos);
      if (after > pos) { pos = after; marker = true; }
    }
  }
  return marker ? std::string(text.substr(pos)) : std::string(text);
}
[[nodiscard]] std::uint32_t lower_cp(std::uint32_t cp) {
  if (cp >= 'A' && cp <= 'Z') return cp + 32;
  if ((cp >= 0x00C0 && cp <= 0x00D6) || (cp >= 0x00D8 && cp <= 0x00DE)) return cp + 32;
  if (cp >= 0x0100 && cp <= 0x017E && (cp % 2) == 0) return cp + 1;
  if (cp == 0x0178) return 0x00FF;
  return cp;
}
void append_utf8(std::string& out, std::uint32_t cp) {
  if (cp <= 0x7F) out.push_back(static_cast<char>(cp));
  else if (cp <= 0x7FF) {
    out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  } else if (cp <= 0xFFFF) {
    out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  } else {
    out.push_back(static_cast<char>(0xF0 | (cp >> 18)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  }
}
[[nodiscard]] std::string lowercase_utf8(std::string_view text) {
  std::string out;
  std::size_t index = 0;
  while (index < text.size()) {
    const std::size_t begin = index;
    const auto cp = decode_utf8(text, index);
    if (!cp.has_value()) { out.append(text, begin, index - begin); continue; }
    append_utf8(out, lower_cp(*cp));
  }
  return out;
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
[[nodiscard]] std::string js_value_string(const Json& value) {
  if (value.is_null()) return "null";
  if (value.is_string()) return value.as_string();
  if (value.is_bool()) return value.as_bool() ? "true" : "false";
  if (value.is_integer()) return std::to_string(value.as_int());
  if (value.is_number()) return js_number(value.as_number());
  if (value.is_array()) {
    std::string out;
    bool first = true;
    for (const Json& item : value.as_array()) {
      if (!first) out.push_back(',');
      first = false;
      if (item.is_null()) continue;
      out += js_value_string(item);
    }
    return out;
  }
  return "[object Object]";
}
[[nodiscard]] std::string trim_start_ws(std::string_view text) {
  return std::string(text.substr(skip_ws(text, 0)));
}
[[nodiscard]] std::string strip_quotes(std::string text) {
  static constexpr std::pair<std::string_view, std::string_view> quotes[] = {
    {"\"", "\""}, {"'", "'"}, {"`", "`"}, {"“", "”"}, {"「", "」"}, {"『", "』"},
  };
  for (const auto& [open, close] : quotes) {
    if (text.size() >= open.size() + close.size() && text.starts_with(open) && text.ends_with(close)) {
      text = trim_ws(std::string_view(text).substr(open.size(), text.size() - open.size() - close.size()));
    }
  }
  return text;
}
[[nodiscard]] std::string first_content_line(std::string_view raw) {
  std::string normalized;
  normalized.reserve(raw.size());
  for (std::size_t i = 0; i < raw.size(); ++i) {
    if (raw[i] == '\r') {
      if (i + 1 < raw.size() && raw[i + 1] == '\n') ++i;
      normalized.push_back('\n');
    } else {
      normalized.push_back(raw[i]);
    }
  }
  std::size_t start = 0;
  while (start <= normalized.size()) {
    const std::size_t newline = normalized.find('\n', start);
    const std::string_view segment = newline == std::string::npos
      ? std::string_view(normalized).substr(start)
      : std::string_view(normalized).substr(start, newline - start);
    const std::string line = trim_ws(segment);
    if (!line.empty() && !line.starts_with("```")) return line;
    if (newline == std::string::npos) break;
    start = newline + 1;
  }
  return std::string();
}
[[nodiscard]] bool slash_allowed(std::string_view draft, char marker) {
  const std::string trimmed = trim_start_ws(draft);
  return !trimmed.empty() && trimmed[0] == marker;
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> sanitizePrediction(std::string_view raw, const cppan::Json& draft) {
  const std::string first = first_content_line(raw);
  if (first.empty()) return std::string();
  std::string text = collapse_ws(first);
  text = trim_ws(strip_leading_label(text));
  text = trim_ws(strip_leading_bullet(text));
  text = strip_quotes(std::move(text));
  if (text.empty()) return std::string();
  if ((text.front() == '/' || text.front() == '!')) {
    if (draft.is_null()) {
      return cppan::unexpected(type_error("Cannot read properties of null (reading 'trimStart')"));
    }
    if (!draft.is_string()) return cppan::unexpected(type_error("draft.trimStart is not a function"));
    if (!slash_allowed(draft.as_string(), text.front())) return std::string();
  }
  if (!draft.is_string()) {
    if (draft.is_null()) {
      return cppan::unexpected(type_error("Cannot read properties of null (reading 'toLocaleLowerCase')"));
    }
    return cppan::unexpected(type_error("draft.toLocaleLowerCase is not a function"));
  }
  const std::string& draft_text = draft.as_string();
  std::string full = text;
  if (!draft_text.empty()) {
    const std::string lower_draft = lowercase_utf8(draft_text);
    const std::string lower_text = lowercase_utf8(text);
    if (lower_text.starts_with(lower_draft)) {
      full = draft_text + slice_from_utf16(text, utf16_length(draft_text));
    } else {
      const bool draft_alnum = !draft_text.empty() &&
        ((draft_text.back() >= 'A' && draft_text.back() <= 'Z') ||
         (draft_text.back() >= 'a' && draft_text.back() <= 'z') ||
         (draft_text.back() >= '0' && draft_text.back() <= '9'));
      const bool text_alnum = !text.empty() &&
        ((text.front() >= 'A' && text.front() <= 'Z') ||
         (text.front() >= 'a' && text.front() <= 'z') ||
         (text.front() >= '0' && text.front() <= '9'));
      full = draft_text + (draft_alnum && text_alnum ? " " : "") + text;
    }
  }
  if (utf16_length(full) <= utf16_length(draft_text)) return std::string();
  if (utf16_length(full) > 120) return std::string();
  return full;
}
[[nodiscard]] cppan::Result<cppan::Json> ghostSuffix(const cppan::Json& prediction, std::string_view draft) {
  if (prediction.is_string() && prediction.as_string().empty()) return opaque_undefined();
  if (draft.empty()) return prediction;
  if (draft.find('\n') != std::string_view::npos) return opaque_undefined();
  const std::string trimmed = trim_start_ws(draft);
  if (!trimmed.empty() && (trimmed.front() == '/' || trimmed.front() == '!')) return opaque_undefined();
  if (prediction.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
  }
  if (!prediction.is_string()) {
    return cppan::unexpected(type_error("prediction.startsWith is not a function"));
  }
  const std::string& predicted = prediction.as_string();
  const std::size_t draft_units = utf16_length(draft);
  if (utf16_length(predicted) <= draft_units) return opaque_undefined();
  if (predicted.starts_with(draft)) return Json::string(slice_from_utf16(predicted, draft_units));
  if (lowercase_utf8(predicted).starts_with(lowercase_utf8(draft))) {
    return Json::string(slice_from_utf16(predicted, draft_units));
  }
  return opaque_undefined();
}
[[nodiscard]] cppan::Result<std::string> buildPromptPredictionInput(std::string_view conversation, const cppan::Json& draft) {
  std::vector<std::string> sections;
  if (!conversation.empty()) {
    sections.push_back("Recent conversation (most recent last):\n\n" + std::string(conversation));
  }
  if (!(draft.is_string() && draft.as_string().empty())) {
    sections.push_back("Current partial user draft (complete this exact input):\n" + js_value_string(draft));
  } else {
    sections.push_back("Predict the single most likely next user prompt.");
  }
  std::string out;
  for (std::size_t i = 0; i < sections.size(); ++i) {
    if (i != 0) out += "\n\n";
    out += sections[i];
  }
  return out;
}
}  // namespace prompt_prediction
