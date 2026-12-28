// Port of src.terminal.chat.session.session-preview (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <ctime>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module session_preview;
namespace session_preview { namespace {
using cppan::Json;
[[nodiscard]] bool is_ws(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 || cp == 0x1680 ||
         cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 || cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] std::optional<std::uint32_t> decode_utf8(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) return std::nullopt;
  std::uint32_t cp = length == 1 ? static_cast<std::uint32_t>(first) : static_cast<std::uint32_t>(first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t offset = 1; offset < length; ++offset) {
    const unsigned char next = static_cast<unsigned char>(text[index + offset]);
    if ((next & 0xC0) != 0x80) return std::nullopt;
    cp = (cp << 6) | static_cast<std::uint32_t>(next & 0x3F); }
  index += length; return cp;
}
[[nodiscard]] std::string trim_ws(std::string_view text) {
  std::size_t start = 0; while (start < text.size()) { std::size_t next = start; const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_ws(*cp)) break;
    start = next; }
  std::size_t cursor = start, end = start; while (cursor < text.size()) { std::size_t next = cursor; const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { end = text.size(); break; }
    if (!is_ws(*cp)) end = next;
    cursor = next; }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] std::string text_of(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_string()) return value->as_string();
  if (value->is_null()) return "null";
  if (value->is_integer()) return std::to_string(value->as_int());
  return "[object Object]";
}
[[nodiscard]] bool attachment_context(std::string_view text) {
  const std::string s = trim_ws(text); constexpr std::string_view prefix = "<attachment id=\"";
  if (!s.starts_with(prefix)) return false;
  std::size_t pos = prefix.size(); const std::size_t digits = pos;
  while (pos < s.size() && s[pos] >= '0' && s[pos] <= '9') ++pos;
  if (pos == digits) return false;
  constexpr std::string_view middle = "\" type=\""; if (!std::string_view(s).substr(pos).starts_with(middle)) return false;
  pos += middle.size(); const std::string_view tail = std::string_view(s).substr(pos);
  for (const std::string_view kind : {"paste", "image", "code", "file"}) {
    if (!tail.starts_with(kind)) continue;
    std::string_view rest = tail.substr(kind.size());
    if (!rest.starts_with('"')) return false;
    rest.remove_prefix(1);
    if (rest.empty()) return false;
    if (rest.front() == '>') return true;
    std::size_t next = 0; const auto cp = decode_utf8(rest, next); return cp.has_value() && is_ws(*cp);
  }
  return false;
}
[[nodiscard]] std::string replace_markers(std::string_view text, bool missing) {
  std::string out; out.reserve(text.size()); std::size_t index = 0;
  while (index < text.size()) {
    if (text[index] != '[') { out.push_back(text[index++]); continue; }
    std::size_t pos = index + 1; std::string_view kind;
    for (const std::string_view candidate : {"paste", "image", "file", "code"}) {
      if ((missing || candidate == "paste" || candidate == "image") && text.substr(pos).starts_with(candidate)) {
        kind = candidate; pos += candidate.size(); break; } }
    if (kind.empty() || !text.substr(pos).starts_with(" #")) { out.push_back(text[index++]); continue; }
    pos += 2; const std::size_t id_start = pos; while (pos < text.size() && text[pos] >= '0' && text[pos] <= '9') ++pos;
    if (pos == id_start) { out.push_back(text[index++]); continue; }
    const std::string_view id = text.substr(id_start, pos - id_start);
    if (missing) { constexpr std::string_view suffix = " — attachment missing]";
      if (!text.substr(pos).starts_with(suffix)) { out.push_back(text[index++]); continue; }
      out += '['; out += kind; out += " #"; out += id; out += " — missing]"; index = pos + suffix.size(); continue; }
    constexpr std::string_view between = " — attachment ";
    if (!text.substr(pos).starts_with(between)) { out.push_back(text[index++]); continue; }
    pos += between.size(); const std::size_t count_start = pos;
    while (pos < text.size() && text[pos] >= '0' && text[pos] <= '9') ++pos;
    if (pos == count_start || pos >= text.size() || text[pos] != ']') { out.push_back(text[index++]); continue; }
    out += '['; out += kind; out += " #"; out += id; out.push_back(']'); index = pos + 1;
  }
  return out;
}
[[nodiscard]] std::string transcript_user_text(const Json::Array& blocks) {
  std::string joined; bool first = true;
  for (const Json& block : blocks) {
    if (!block.is_object()) continue;
    const Json* type = block.find("type"); if (type == nullptr || !type->is_string() || type->as_string() != "text") continue;
    const Json* text = block.find("text"); if (text == nullptr || !text->is_string() || attachment_context(text->as_string())) continue;
    if (!first) joined += "\n\n";
    joined += text->as_string();
    first = false;
  }
  return replace_markers(replace_markers(joined, false), true);
}
[[nodiscard]] std::string content_text(const Json::Array& blocks) {
  std::string out;
  for (const Json& block : blocks) {
    if (!block.is_object()) continue;
    const Json* type = block.find("type"); const std::string_view kind = type != nullptr && type->is_string() ? type->as_string() : std::string_view{};
    if (kind == "reasoning") continue;
    if (kind == "text") { const Json* text = block.find("text"); if (text != nullptr && text->is_string()) out += text->as_string(); continue; }
    if (kind == "tool-call") { out += text_of(block.find("name")); out.push_back('('); out += text_of(block.find("arguments")); out.push_back(')'); continue; }
    out.push_back('['); out += type != nullptr && type->is_string() ? type->as_string() : std::string("content"); out.push_back(']');
  }
  return out;
}
[[nodiscard]] std::string normalize_space(std::string_view text) {
  std::string out; bool pending = false; std::size_t index = 0;
  while (index < text.size()) {
    const std::size_t start = index; const auto cp = decode_utf8(text, index);
    if (!cp.has_value()) { if (pending && !out.empty()) out.push_back(' '); pending = false; out.push_back(text[index]); ++index; continue; }
    if (is_ws(*cp)) { pending = true; continue; }
    if (pending && !out.empty()) out.push_back(' ');
    pending = false; out.append(text.substr(start, index - start));
  }
  return out;
}
[[nodiscard]] std::size_t utf16_length(std::string_view text) {
  std::size_t units = 0, index = 0;
  while (index < text.size()) { std::size_t next = index; const auto cp = decode_utf8(text, next);
    units += !cp.has_value() ? 1 : (*cp > 0xFFFF ? 2 : 1); index = !cp.has_value() ? index + 1 : next; }
  return units;
}
[[nodiscard]] std::string utf16_prefix(std::string_view text, std::size_t target) {
  std::string out; std::size_t used = 0, index = 0;
  while (index < text.size()) {
    std::size_t next = index; const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { if (used + 1 > target) break; out.push_back(text[index]); ++used; ++index; continue; }
    const std::size_t units = *cp > 0xFFFF ? 2 : 1; if (used + units > target) break;
    out.append(text.substr(index, next - index)); used += units; index = next;
  }
  return out;
}
[[nodiscard]] std::string preview_time(double value) {
  if (!std::isfinite(value) || value <= 0) return "";
  const std::time_t seconds = static_cast<std::time_t>(value / 1000.0); std::tm parts{}; localtime_r(&seconds, &parts);
  char buffer[32]; std::snprintf(buffer, sizeof buffer, "%02d-%02d %02d:%02d", parts.tm_mon + 1, parts.tm_mday, parts.tm_hour, parts.tm_min);
  return buffer;
}
[[nodiscard]] bool truthy(const Json& value) {
  switch (value.kind()) { case Json::Kind::Null: return false; case Json::Kind::Bool: return value.as_bool(); case Json::Kind::Int: return value.as_int() != 0;
    case Json::Kind::Real: return value.as_real() != 0.0; case Json::Kind::String: return !value.as_string().empty();
    case Json::Kind::Array: case Json::Kind::Object: return true; }
  return false;
}
[[nodiscard]] double to_number(const Json& value) {
  if (value.is_number()) return value.as_number();
  if (value.is_bool()) return value.as_bool() ? 1.0 : 0.0;
  return 0.0;
}
[[nodiscard]] cppan::PortError type_error(std::string message) { return cppan::PortError{"TypeError", std::move(message)}; }
}  // namespace
[[nodiscard]] cppan::Result<std::vector<std::string>> summarizeSessionPreview(const cppan::Json& events, const cppan::Json& maxLines, const cppan::Json& timestamps) {
  if (events.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
  if (!events.is_array()) return std::vector<std::string>{};
  const double limit = std::max(1.0, to_number(maxLines)); const bool with_times = truthy(timestamps);
  std::vector<std::string> lines;
  for (std::size_t index = events.as_array().size(); index > 0 && static_cast<double>(lines.size()) < limit; --index) {
    const Json& event = events.as_array()[index - 1]; if (!event.is_object()) continue;
    const Json* type = event.find("type"); const std::string_view kind = type != nullptr && type->is_string() ? type->as_string() : std::string_view{};
    std::string label, text;
    if (kind == "user/message") {
      const Json* data = event.find("data"); if (data == nullptr || !data->is_object()) continue;
      const Json* source = data->find("source"); if (source == nullptr || !source->is_object()) continue;
      const Json* source_kind = source->find("kind"); if (source_kind == nullptr || !source_kind->is_string() || source_kind->as_string() != "user") continue;
      const Json* content = data->find("content"); if (content == nullptr || !content->is_array()) continue;
      label = "You"; text = transcript_user_text(content->as_array());
    } else if (kind == "assistant/message") {
      const Json* data = event.find("data"); const Json* message = data != nullptr && data->is_object() ? data->find("message") : nullptr;
      const Json* content = message != nullptr && message->is_object() ? message->find("content") : nullptr;
      if (content == nullptr || !content->is_array()) continue;
      label = "Assistant"; text = content_text(content->as_array());
    } else continue;
    const std::string flat = normalize_space(text); if (flat.empty()) continue;
    const std::string excerpt = utf16_length(flat) > 160 ? utf16_prefix(flat, 160) + "…" : flat;
    const Json* time_value = event.find("time");
    const double stamp_value = time_value != nullptr && time_value->is_number() ? time_value->as_number() : std::numeric_limits<double>::quiet_NaN();
    const std::string stamp = with_times ? preview_time(stamp_value) : "";
    lines.push_back(stamp.empty() ? label + ": " + excerpt : stamp + "  " + label + ": " + excerpt);
  }
  return std::vector<std::string>(lines.rbegin(), lines.rend());
}
}  // namespace session_preview
