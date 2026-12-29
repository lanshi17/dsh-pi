// Port of src.terminal.chat.workspace.search (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module search;
namespace search {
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
[[nodiscard]] std::string lower_ascii(std::string_view text) {
  std::string out;
  out.reserve(text.size());
  for (const char ch : text) out.push_back(ch >= 'A' && ch <= 'Z' ? static_cast<char>(ch + 32) : ch);
  return out;
}
[[nodiscard]] std::string collapse_all_ws(std::string_view text) {
  std::string out;
  bool in_space = false;
  std::size_t index = 0;
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) {
      if (in_space) { out.push_back(' '); in_space = false; }
      out.push_back(text[index]);
      ++index;
      continue;
    }
    if (is_ws(*cp)) {
      if (!in_space) out.push_back(' ');
      in_space = true;
    } else {
      in_space = false;
      out.append(text.substr(index, next - index));
    }
    index = next;
  }
  return out;
}
[[nodiscard]] std::string trim_ascii(std::string_view text) {
  std::size_t begin = 0, end = text.size();
  while (begin < end && text[begin] == ' ') ++begin;
  while (end > begin && text[end - 1] == ' ') --end;
  return std::string(text.substr(begin, end - begin));
}
[[nodiscard]] std::string trim_start_js(std::string_view text) {
  std::size_t index = 0;
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_ws(*cp)) break;
    index = next;
  }
  return std::string(text.substr(index));
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_string()) return value->as_string();
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_number()) {
    const double n = value->as_number();
    if (std::trunc(n) == n && std::fabs(n) < 1e15) return std::to_string(static_cast<std::int64_t>(n));
    return std::to_string(n);
  }
  return "[object Object]";
}
[[nodiscard]] const Json* field(const Json* value, std::string_view name) {
  return value != nullptr && value->is_object() ? value->find(name) : nullptr;
}
[[nodiscard]] bool attachment_context(std::string_view text) {
  const std::string trimmed = trim_start_js(text);
  if (!trimmed.starts_with("<attachment id=\"")) return false;
  std::size_t index = 16;
  const std::size_t digits_start = index;
  while (index < trimmed.size() && trimmed[index] >= '0' && trimmed[index] <= '9') ++index;
  if (index == digits_start || !std::string_view(trimmed).substr(index).starts_with("\" type=\"")) return false;
  index += 8;
  std::size_t type_start = index;
  while (index < trimmed.size() && trimmed[index] >= 'a' && trimmed[index] <= 'z') ++index;
  const std::string type = trimmed.substr(type_start, index - type_start);
  if (type != "paste" && type != "image" && type != "code" && type != "file") return false;
  if (index >= trimmed.size() || trimmed[index] != '"') return false;
  ++index;
  if (index >= trimmed.size()) return false;
  if (trimmed[index] == '>') return true;
  std::size_t next = index;
  const auto cp = decode_utf8(trimmed, next);
  return cp.has_value() && is_ws(*cp);
}
[[nodiscard]] bool is_digits(std::string_view s, std::size_t begin, std::size_t& end) {
  end = begin;
  while (end < s.size() && s[end] >= '0' && s[end] <= '9') ++end;
  return end > begin;
}
[[nodiscard]] std::string replace_markers(std::string_view text) {
  static constexpr std::string_view dash = " — attachment ";
  std::string out;
  std::size_t pos = 0;
  while (pos < text.size()) {
    const std::size_t open = text.find('[', pos);
    if (open == std::string_view::npos) { out.append(text.substr(pos)); break; }
    out.append(text.substr(pos, open - pos));
    std::size_t index = open + 1;
    std::size_t type_end = index;
    while (type_end < text.size() && text[type_end] >= 'a' && text[type_end] <= 'z') ++type_end;
    const std::string_view type = text.substr(index, type_end - index);
    bool replaced = false;
    if ((type == "paste" || type == "image" || type == "file" || type == "code") &&
        type_end + 2 <= text.size() && text[type_end] == ' ' && text[type_end + 1] == '#') {
      std::size_t num_end = 0;
      if (is_digits(text, type_end + 2, num_end)) {
        const std::string_view number = text.substr(type_end + 2, num_end - (type_end + 2));
        if (text.substr(num_end).starts_with(dash)) {
          std::size_t tail_end = 0;
          const std::size_t after_dash = num_end + dash.size();
          if ((type == "paste" || type == "image") && is_digits(text, after_dash, tail_end) &&
              tail_end < text.size() && text[tail_end] == ']') {
            out += "[" + std::string(type) + " #" + std::string(number) + "]";
            pos = tail_end + 1;
            replaced = true;
          } else if (text.substr(after_dash).starts_with("missing]")) {
            out += "[" + std::string(type) + " #" + std::string(number) + " — missing]";
            pos = after_dash + 8;
            replaced = true;
          }
        }
      }
    }
    if (!replaced) { out.push_back('['); pos = open + 1; }
  }
  return out;
}
[[nodiscard]] std::string display_inline(std::string_view text) {
  std::string out;
  std::size_t index = 0;
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { out.push_back(text[index]); ++index; continue; }
    if (*cp <= 0x1F || (*cp >= 0x7F && *cp <= 0x9F)) {
      char buffer[8];
      std::snprintf(buffer, sizeof buffer, "\\x%02x", static_cast<unsigned int>(*cp));
      out += buffer;
    } else {
      out.append(text.substr(index, next - index));
    }
    index = next;
  }
  return out;
}
[[nodiscard]] std::string transcript_user_text(const Json* content) {
  std::string joined;
  bool first = true;
  if (content != nullptr && content->is_array()) {
    for (const Json& block : content->as_array()) {
      if (!block.is_object()) continue;
      const Json* type = block.find("type");
      if (type == nullptr || !type->is_string() || type->as_string() != "text") continue;
      const Json* text = block.find("text");
      if (text == nullptr || !text->is_string()) continue;
      if (attachment_context(text->as_string())) continue;
      if (!first) joined += "\n\n";
      first = false;
      joined += text->as_string();
    }
  }
  return replace_markers(joined);
}
[[nodiscard]] std::string content_text(const Json* content) {
  std::string out;
  if (content == nullptr || !content->is_array()) return out;
  for (const Json& block : content->as_array()) {
    if (!block.is_object()) continue;
    const Json* type = block.find("type");
    const std::string kind = type != nullptr && type->is_string() ? type->as_string() : "";
    if (kind == "reasoning") continue;
    if (kind == "text") {
      const Json* text = block.find("text");
      if (text != nullptr && text->is_string()) out += text->as_string();
      continue;
    }
    if (kind == "tool-call") {
      out += js_string(block.find("name")) + "(" + js_string(block.find("arguments")) + ")";
      continue;
    }
    out += "[" + (type != nullptr && type->is_string() ? kind : std::string("content")) + "]";
  }
  return out;
}
[[nodiscard]] std::string build_snippet(std::string_view text, std::string_view query) {
  const std::string flat = trim_ascii(collapse_all_ws(text));
  const std::size_t at = lower_ascii(flat).find(query);
  if (at == std::string::npos) return display_inline(flat.substr(0, std::min<std::size_t>(flat.size(), 110)));
  const std::size_t start = at > 55 ? at - 55 : 0;
  const std::size_t end = std::min(flat.size(), at + query.size() + 55);
  std::string snippet;
  if (start != 0) snippet += "…";
  snippet.append(flat.substr(start, end - start));
  if (end != flat.size()) snippet += "…";
  return display_inline(snippet);
}
struct Searchable { bool found = false; bool failed = false; std::string role; std::string text; std::string error; };
[[nodiscard]] double limit_value(const Json& value) {
  if (value.is_null()) return 0.0;
  if (value.is_number()) return value.as_number();
  if (value.is_bool()) return value.as_bool() ? 1.0 : 0.0;
  if (value.is_string()) return std::numeric_limits<double>::quiet_NaN();
  return std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> searchTranscript(const cppan::Json& events, std::string_view query,
                                                         const cppan::Json& limit, const cppan::Json& role) {
  const std::string needle = lower_ascii(trim_ascii(collapse_all_ws(query)));
  if (needle.empty()) {
    return Json::object({{"matches", Json::array()}, {"total", Json::real(0.0)}});
  }
  if (events.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'entries')"));
  if (!events.is_array()) {
    return cppan::unexpected(type_error("events.entries is not a function or its return value is not iterable"));
  }
  const double cap = std::max(1.0, limit_value(limit));
  Json::Array matches;
  double total = 0;
  bool has_turn = false;
  double turn = 0;
  for (std::size_t index = 0; index < events.as_array().size(); ++index) {
    const Json& event = events.as_array()[index];
    if (!event.is_object()) {
      return cppan::unexpected(type_error(event.is_null() ? "Cannot read properties of null (reading 'type')"
                                                          : "Cannot read properties of undefined (reading 'type')"));
    }
    const Json* type_field = event.find("type");
    const std::string kind = type_field != nullptr && type_field->is_string() ? type_field->as_string() : "";
    if (kind == "turn/start") {
      const Json* data = event.find("data");
      if (data == nullptr || !data->is_object()) {
        return cppan::unexpected(type_error(data == nullptr ? "Cannot read properties of undefined (reading 'turn')"
                                                            : "Cannot read properties of null (reading 'turn')"));
      }
      const Json* value = data->find("turn");
      if (value != nullptr && value->is_number()) { has_turn = true; turn = value->as_number(); }
    }
    Searchable searchable;
    if (kind == "user/message") {
      const Json* data = event.find("data");
      if (data == nullptr || !data->is_object()) {
        return cppan::unexpected(type_error(data == nullptr ? "Cannot read properties of undefined (reading 'source')"
                                                            : "Cannot read properties of null (reading 'source')"));
      }
      const Json* source = data->find("source");
      const Json* source_kind = field(source, "kind");
      if (source_kind != nullptr && source_kind->is_string() && source_kind->as_string() == "user") {
        searchable.found = true;
        searchable.role = "you";
        searchable.text = transcript_user_text(data->find("content"));
      }
    } else if (kind == "assistant/message") {
      const Json* data = event.find("data");
      const Json* message = field(data, "message");
      const Json* content = field(message, "content");
      std::string joined;
      bool first = true;
      if (content != nullptr && content->is_array()) {
        for (const Json& block : content->as_array()) {
          if (!block.is_object()) continue;
          const Json* block_type = block.find("type");
          if (block_type == nullptr || !block_type->is_string() || block_type->as_string() != "text") continue;
          const Json* text = block.find("text");
          if (text == nullptr || !text->is_string()) continue;
          if (!first) joined += "\n\n";
          first = false;
          joined += text->as_string();
        }
      }
      if (!joined.empty()) { searchable.found = true; searchable.role = "assistant"; searchable.text = std::move(joined); }
    } else if (kind == "tool/call") {
      const Json* data = event.find("data");
      searchable.found = true;
      searchable.role = "tool";
      searchable.text = js_string(field(data, "name")) + " " + js_string(field(data, "arguments"));
    } else if (kind == "tool/result") {
      const Json* data = event.find("data");
      const Json* message = field(data, "message");
      searchable.found = true;
      searchable.role = "result";
      searchable.text = content_text(field(message, "content"));
    }
    if (!searchable.found) continue;
    if (!role.is_string() || role.as_string() != searchable.role) continue;
    const std::string flat = lower_ascii(collapse_all_ws(searchable.text));
    double occurrences = 0;
    for (std::size_t from = 0; from < flat.size();) {
      const std::size_t at = flat.find(needle, from);
      if (at == std::string::npos) break;
      occurrences += 1;
      from = at + needle.size();
    }
    if (occurrences == 0) continue;
    total += 1;
    if (static_cast<double>(matches.size()) >= cap) continue;
    Json::Object match;
    match.emplace_back("index", Json::real(static_cast<double>(index)));
    match.emplace_back("turn", has_turn ? Json::real(turn) : opaque_undefined());
    match.emplace_back("role", Json::string(searchable.role));
    match.emplace_back("snippet", Json::string(build_snippet(searchable.text, needle)));
    match.emplace_back("occurrences", Json::real(occurrences));
    matches.push_back(Json::object(std::move(match)));
  }
  return Json::object({{"matches", Json::array(std::move(matches))}, {"total", Json::real(total)}});
}
[[nodiscard]] const cppan::Json& zero_search_result() {
  static const cppan::Json value = cppan::Json::object(
      {{"matches", cppan::Json::array()}, {"total", cppan::Json::real(0.0)}});
  return value;
}
[[nodiscard]] const cppan::Json* searchTranscriptFast(const cppan::Json& events, std::string_view query,
                                                      const cppan::Json& limit, const cppan::Json& role) {
  if (query.empty()) return &zero_search_result();
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> result = searchTranscript(events, query, limit, role);
  if (!result.has_value()) throw result.error();
  storage = *result;
  return &storage;
}
}  // namespace search
