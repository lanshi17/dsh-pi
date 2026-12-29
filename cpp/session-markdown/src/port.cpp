// Port of src.terminal.chat.session.session-markdown (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <cstdio>
#include <ctime>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module session_markdown;
namespace session_markdown {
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
[[nodiscard]] std::string trim_js(std::string_view text) {
  std::size_t begin = 0;
  while (begin < text.size()) {
    std::size_t next = begin;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_ws(*cp)) break;
    begin = next;
  }
  std::size_t end = text.size();
  while (end > begin) {
    std::size_t start = end - 1;
    while (start > begin && (static_cast<unsigned char>(text[start]) & 0xC0) == 0x80) --start;
    std::size_t next = start;
    const auto cp = decode_utf8(text, next);
    if (cp.has_value() && next == end && is_ws(*cp)) end = start;
    else break;
  }
  return std::string(text.substr(begin, end - begin));
}
[[nodiscard]] const Json* field(const Json* value, std::string_view name) {
  return value != nullptr && value->is_object() ? value->find(name) : nullptr;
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
  if (value->is_array()) return "";
  if (value->is_object()) return "[object Object]";
  return "undefined";
}
[[nodiscard]] std::string display_text(std::string_view text, bool inline_text) {
  std::string out;
  std::size_t index = 0;
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { out.push_back(text[index]); ++index; continue; }
    const bool control = *cp <= 0x09 || (*cp >= 0x0B && *cp <= 0x1F) || (*cp >= 0x7F && *cp <= 0x9F);
    if (control || (inline_text && *cp == 0x0A)) {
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
[[nodiscard]] bool attachment_context(std::string_view text) {
  std::size_t start = 0;
  while (start < text.size()) {
    std::size_t next = start;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_ws(*cp)) break;
    start = next;
  }
  const std::string_view trimmed = text.substr(start);
  if (!trimmed.starts_with("<attachment id=\"")) return false;
  std::size_t index = 16;
  const std::size_t digits_start = index;
  while (index < trimmed.size() && trimmed[index] >= '0' && trimmed[index] <= '9') ++index;
  if (index == digits_start || !trimmed.substr(index).starts_with("\" type=\"")) return false;
  index += 8;
  const std::size_t type_start = index;
  while (index < trimmed.size() && trimmed[index] >= 'a' && trimmed[index] <= 'z') ++index;
  const std::string_view type = trimmed.substr(type_start, index - type_start);
  if (type != "paste" && type != "image" && type != "code" && type != "file") return false;
  if (index >= trimmed.size() || trimmed[index] != '"') return false;
  ++index;
  if (index >= trimmed.size()) return false;
  if (trimmed[index] == '>') return true;
  std::size_t next = index;
  const auto cp = decode_utf8(trimmed, next);
  return cp.has_value() && is_ws(*cp);
}
[[nodiscard]] std::string content_text(const Json* content, bool skip_attachments, bool skip_tool_calls) {
  std::string out;
  if (content == nullptr || !content->is_array()) return out;
  for (const Json& block : content->as_array()) {
    if (!block.is_object()) continue;
    const Json* type = block.find("type");
    const std::string kind = type != nullptr && type->is_string() ? type->as_string() : "";
    if (kind == "reasoning") continue;
    if (skip_tool_calls && kind == "tool-call") continue;
    if (kind == "text") {
      const Json* text = block.find("text");
      if (text != nullptr && text->is_string()) {
        if (skip_attachments && attachment_context(text->as_string())) continue;
        out += text->as_string();
      }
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
[[nodiscard]] bool is_surface_eligible(std::string_view type) {
  return type == "system/message" || type == "developer/message" || type == "user/message" ||
         type == "assistant/message" || type == "tool/result";
}
[[nodiscard]] const Json* surface_op(const Json& event) {
  const Json* type = field(&event, "type");
  if (type == nullptr || !type->is_string() || !is_surface_eligible(type->as_string())) return nullptr;
  return field(&event, "surfaceOp");
}
[[nodiscard]] bool is_replacement(const Json& event) {
  const Json* op = surface_op(event);
  if (op == nullptr) return false;
  return !(op->is_string() && op->as_string() == "append");
}
[[nodiscard]] bool is_append(const Json& event) {
  const Json* op = surface_op(event);
  return op != nullptr && op->is_string() && op->as_string() == "append";
}
[[nodiscard]] std::string tool_label(std::string_view name) {
  if (name == "edit" || name == "write" || name == "apply_patch") return "Edit";
  if (name == "read" || name == "read_image") return "Read";
  if (name == "dsh_ocr" || name == "ocr") return "OCR";
  if (name == "web_search" || name == "deepseek_web_search" || name == "websearch") return "Websearch";
  if (name == "bash" || name == "sh" || name == "shell") return "Bash";
  if (name == "browser") return "Browser";
  if (name.empty()) return "";
  std::string out(name);
  if (out[0] >= 'a' && out[0] <= 'z') out[0] = static_cast<char>(out[0] - 32);
  return out;
}
[[nodiscard]] std::string fence(std::string_view text, std::string_view language) {
  std::size_t longest = 0, current = 0;
  for (const char ch : text) {
    if (ch == '`') { ++current; if (current > longest) longest = current; }
    else current = 0;
  }
  const std::size_t ticks = longest + 1 > 3 ? longest + 1 : 3;
  const std::string marker(ticks, '`');
  return marker + std::string(language) + "\n" + std::string(text) + "\n" + marker;
}
[[nodiscard]] std::string timestamp(const Json* value) {
  if (value == nullptr || !value->is_number()) return "unknown";
  const double raw = value->as_number();
  if (!std::isfinite(raw) || raw <= 0) return "unknown";
  const double ms = std::trunc(raw);
  const std::time_t seconds = static_cast<std::time_t>(std::floor(ms / 1000.0));
  const int millis = static_cast<int>(ms - static_cast<double>(seconds) * 1000.0);
  std::tm parts{};
  gmtime_r(&seconds, &parts);
  char buffer[64];
  std::snprintf(buffer, sizeof buffer, "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ", parts.tm_year + 1900,
                parts.tm_mon + 1, parts.tm_mday, parts.tm_hour, parts.tm_min, parts.tm_sec, millis);
  return buffer;
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> renderSessionMarkdown(const cppan::Json& events, const cppan::Json& meta) {
  if (!meta.is_object()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'title')"));
  const Json* title_field = meta.find("title");
  const Json* session_field = meta.find("sessionId");
  const Json* cwd_field = meta.find("cwd");
  const std::string raw_title = js_string(title_field);
  const std::string session_id = js_string(session_field);
  const std::string chosen_title = trim_js(raw_title).empty() ? "Session " + session_id : raw_title;
  if (events.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
  }
  if (!events.is_array()) {
    return cppan::unexpected(type_error("events is not iterable"));
  }
  std::vector<std::string> lines;
  lines.push_back("# " + display_text(chosen_title, false));
  lines.push_back("");
  lines.push_back("- Session: " + display_text(session_id, false));
  lines.push_back("- Workspace: " + display_text(js_string(cwd_field), false));
  lines.push_back("- Created: " + timestamp(meta.find("createdAt")));
  lines.push_back("- Exported: " + timestamp(meta.find("exportedAt")));
  lines.push_back("- Events: " + std::to_string(events.as_array().size()));
  lines.push_back("");
  std::set<std::string> transcript_calls;
  for (const Json& event : events.as_array()) {
    if (!event.is_object() || !is_append(event)) continue;
    const Json* type = event.find("type");
    if (type == nullptr || !type->is_string() || type->as_string() != "assistant/message") continue;
    const Json* data = event.find("data");
    const Json* message = field(data, "message");
    const Json* content = field(message, "content");
    if (content == nullptr || !content->is_array()) continue;
    for (const Json& block : content->as_array()) {
      if (!block.is_object()) continue;
      const Json* block_type = block.find("type");
      if (block_type == nullptr || !block_type->is_string() || block_type->as_string() != "tool-call") continue;
      const Json* id = block.find("id");
      if (id != nullptr && id->is_string()) transcript_calls.insert(id->as_string());
    }
  }
  static constexpr std::string_view compaction = "… earlier context was compacted …";
  for (const Json& event : events.as_array()) {
    if (!event.is_object()) continue;
    const Json* type_field = event.find("type");
    const std::string kind = type_field != nullptr && type_field->is_string() ? type_field->as_string() : "";
    if (is_replacement(event)) {
      if (kind == "user/message") {
        lines.push_back("*" + std::string(compaction) + "*");
        lines.push_back("");
      }
      continue;
    }
    if (kind == "turn/start") {
      const Json* data = event.find("data");
      lines.push_back("## Turn " + js_string(field(data, "turn")));
      lines.push_back("");
    } else if (kind == "user/message") {
      const Json* data = event.find("data");
      const Json* source = field(data, "source");
      const Json* source_kind = field(source, "kind");
      if (source_kind == nullptr || !source_kind->is_string() || source_kind->as_string() != "user") continue;
      const std::string text = trim_js(content_text(field(data, "content"), true, false));
      if (text.empty()) continue;
      lines.push_back("### You");
      lines.push_back("");
      lines.push_back(display_text(text, false));
      lines.push_back("");
    } else if (kind == "assistant/message") {
      const Json* data = event.find("data");
      const Json* message = field(data, "message");
      const std::string text = trim_js(content_text(field(message, "content"), false, true));
      if (text.empty()) continue;
      lines.push_back("### Assistant");
      lines.push_back("");
      lines.push_back(display_text(text, false));
      lines.push_back("");
    } else if (kind == "tool/call") {
      const Json* data = event.find("data");
      const Json* call_id = field(data, "callId");
      if (call_id == nullptr || !call_id->is_string() || !transcript_calls.contains(call_id->as_string())) continue;
      lines.push_back("### Tool call · " + display_text(tool_label(js_string(field(data, "name"))), false));
      lines.push_back("");
      lines.push_back(fence(display_text(js_string(field(data, "arguments")), false), "json"));
      lines.push_back("");
    } else if (kind == "tool/result") {
      const Json* data = event.find("data");
      const Json* error = field(data, "error");
      if (error != nullptr) {
        if (!error->is_object()) {
          return cppan::unexpected(type_error("Cannot read properties of null (reading 'name')"));
        }
        auto part = [&](std::string_view name) -> std::string {
          const Json* value = error->find(name);
          if (value == nullptr || value->is_null()) return "";
          return js_string(value);
        };
        std::string joined = part("name") + ": " + part("code");
        if (error->find("reason") != nullptr) joined += ": " + part("reason");
        lines.push_back("### Tool result · error");
        lines.push_back("");
        lines.push_back(display_text(joined, false));
        lines.push_back("");
      }
      const Json* message = field(data, "message");
      const std::string text = trim_js(content_text(field(message, "content"), false, false));
      if (text.empty()) continue;
      lines.push_back("### Tool result");
      lines.push_back("");
      lines.push_back(fence(display_text(text, false), ""));
      lines.push_back("");
    }
  }
  std::string joined;
  for (std::size_t index = 0; index < lines.size(); ++index) {
    if (index > 0) joined += "\n";
    joined += lines[index];
  }
  return trim_js(joined) + "\n";
}
void hash_json_value(const cppan::Json& value, std::uint64_t& hash) {
  auto mix = [&](std::uint64_t part) { hash ^= part; hash *= 1099511628211ULL; };
  mix(static_cast<std::uint64_t>(value.kind()));
  if (value.is_null()) return;
  if (value.is_bool()) { mix(value.as_bool() ? 1ULL : 0ULL); return; }
  if (value.is_number()) { const double number = value.as_number(); std::uint64_t bits = 0; std::memcpy(&bits, &number, sizeof(bits)); mix(bits); return; }
  if (value.is_string()) { for (const unsigned char byte : value.as_string()) mix(byte); mix(value.as_string().size()); return; }
  if (value.is_array()) { mix(value.as_array().size()); for (const cppan::Json& item : value.as_array()) hash_json_value(item, hash); return; }
  if (value.is_object()) { mix(value.as_object().size()); for (const auto& [key, item] : value.as_object()) { for (const unsigned char byte : key) mix(byte); mix(key.size()); hash_json_value(item, hash); } }
}
[[nodiscard]] std::string_view renderSessionMarkdownFast(const cppan::Json& events, const cppan::Json& meta) {
  static thread_local std::string storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL;
  hash_json_value(events, hash); hash_json_value(meta, hash);
  if (cached && cached_hash == hash) return storage;
  auto built = renderSessionMarkdown(events, meta);
  if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return storage;
}
}  // namespace session_markdown
