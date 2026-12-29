// Port of src.terminal.chat.session.session-html (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <ctime>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module session_html;
namespace session_html {
namespace {
using cppan::Json;
static constexpr std::string_view STYLE = R"CPPSTYLE(
:root { color-scheme: light dark; --paper: #fff; --ink: #1e2e39; --sub: #526370; --line: #d7e0e3; --accent: #006958; --user: #ecf7f4; --code: #f4f6f8; --bad: #ac321a }
@media (prefers-color-scheme: dark) {
  :root { --paper: #13191d; --ink: #e1e9ee; --sub: #a7b9c4; --line: #37444c; --accent: #7addc4; --user: #17312d; --code: #1a2329; --bad: #ffac9b }
}
body { max-width: 52rem; margin: auto; padding: 2rem clamp(1rem, 4vw, 3rem) 5rem; background: var(--paper); color: var(--ink); font: 1rem/1.7 system-ui, sans-serif; overflow-wrap: anywhere }
header, h2 { border-bottom: 1px solid var(--line); padding-bottom: .8rem; color: var(--sub); font-size: .875rem }
h1 { font-size: 1.7rem; line-height: 1.3; margin: .4rem 0 1rem; color: var(--ink) }
h2 { margin: 2rem 0 1rem }
article { padding: .9rem 1rem; margin: .6rem 0; border-radius: .7rem }
.user { background: var(--user) }
strong { font-size: .9rem; color: var(--accent) }
pre { margin: .5rem 0 0; font: inherit; white-space: pre-wrap; tab-size: 4 }
details { margin: .5rem 0; background: var(--code); border: 1px solid var(--line); border-radius: .55rem; padding: .6rem 1rem }
summary { cursor: pointer; color: var(--sub); font-size: .875rem; font-weight: 600 }
summary:hover, summary:focus-visible { color: var(--accent) }
.failed { border-color: var(--bad) }
.failed summary { color: var(--bad) }
details pre { font: .87rem/1.55 ui-monospace, monospace; max-height: 65vh; overflow: auto }
@media print { details pre { max-height: none; overflow: visible } }
)CPPSTYLE";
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
[[nodiscard]] bool truthy(const Json* value) {
  if (value == nullptr || value->is_null()) return false;
  if (value->is_bool()) return value->as_bool();
  if (value->is_number()) return value->as_number() != 0.0;
  if (value->is_string()) return !value->as_string().empty();
  return true;
}
[[nodiscard]] std::string strip_ansi(std::string_view text) {
  std::string out;
  std::size_t index = 0;
  while (index < text.size()) {
    const unsigned char ch = static_cast<unsigned char>(text[index]);
    bool csi = ch == 0x1B && index + 1 < text.size() && text[index + 1] == '[';
    bool osc = ch == 0x1B && index + 1 < text.size() && text[index + 1] == ']';
    std::size_t prefix = csi || osc ? 2 : 0;
    if (ch == 0xC2 && index + 1 < text.size() && static_cast<unsigned char>(text[index + 1]) == 0x9B) { csi = true; prefix = 2; }
    if (ch == 0xC2 && index + 1 < text.size() && static_cast<unsigned char>(text[index + 1]) == 0x9D) { osc = true; prefix = 2; }
    if (csi) {
      index += prefix;
      while (index < text.size()) {
        const unsigned char final = static_cast<unsigned char>(text[index]);
        ++index;
        if (final >= 0x40 && final <= 0x7E) break;
      }
      continue;
    }
    if (osc) {
      index += prefix;
      while (index < text.size()) {
        if (text[index] == '\a') { ++index; break; }
        if (text[index] == 0x1B && index + 1 < text.size() && text[index + 1] == '\\') { index += 2; break; }
        ++index;
      }
      continue;
    }
    out.push_back(text[index]);
    ++index;
  }
  return out;
}
[[nodiscard]] std::string escape_html(std::string_view text) {
  const std::string stripped = strip_ansi(text);
  std::string out;
  for (const char ch : stripped) {
    switch (ch) {
      case '&': out += "&amp;"; break;
      case '<': out += "&lt;"; break;
      case '>': out += "&gt;"; break;
      case '"': out += "&quot;"; break;
      case '\'': out += "&#39;"; break;
      default: out.push_back(ch); break;
    }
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
[[nodiscard]] std::string visible_text(const Json* content, bool skip_attachments) {
  std::vector<std::string> parts;
  if (content != nullptr && content->is_array()) {
    for (const Json& block : content->as_array()) {
      if (!block.is_object()) continue;
      const Json* type = block.find("type");
      if (type == nullptr || !type->is_string()) continue;
      const std::string kind = type->as_string();
      if (kind == "text") {
        const Json* text = block.find("text");
        if (text == nullptr || !text->is_string()) continue;
        if (skip_attachments && attachment_context(text->as_string())) continue;
        parts.push_back(text->as_string());
      } else if (kind == "image") {
        const Json* attachment = block.find("attachment");
        const Json* name = field(attachment, "name");
        const Json* media = field(attachment, "mediaType");
        const std::string label = name != nullptr && !name->is_null() ? js_string(name) : js_string(media);
        parts.push_back("[图片 · " + label + " · " + js_string(field(attachment, "width")) + " × " +
                        js_string(field(attachment, "height")) + "]");
      } else if (kind == "file") {
        const Json* attachment = block.find("attachment");
        parts.push_back("[文件 · " + js_string(field(attachment, "name")) + " · " +
                        js_string(field(attachment, "bytes")) + " 字节]");
      }
    }
  }
  std::string out;
  for (std::size_t index = 0; index < parts.size(); ++index) {
    if (index > 0) out += "\n";
    out += parts[index];
  }
  return out;
}
[[nodiscard]] std::string time_html(const Json* value) {
  double raw = 0;
  if (value != nullptr && value->is_number()) raw = value->as_number();
  if (!std::isfinite(raw)) return "Invalid Date";
  const double ms = std::trunc(raw);
  const std::time_t seconds = static_cast<std::time_t>(std::floor(ms / 1000.0));
  std::tm parts{};
  gmtime_r(&seconds, &parts);
  char buffer[64];
  std::snprintf(buffer, sizeof buffer, "%04d-%02d-%02d %02d:%02d:%02d UTC", parts.tm_year + 1900,
                parts.tm_mon + 1, parts.tm_mday, parts.tm_hour, parts.tm_min, parts.tm_sec);
  return buffer;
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
[[nodiscard]] std::string tool_html(std::string_view label, std::string_view text, bool failed) {
  return "<details" + std::string(failed ? " class=\"failed\" open" : "") + "><summary>" + escape_html(label) +
         "</summary><pre>" + escape_html(text) + "</pre></details>";
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> renderSessionHtml(const cppan::Json& events, const cppan::Json& meta) {
  if (!meta.is_object()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'title')"));
  const std::string raw_title = trim_js(js_string(meta.find("title")));
  const std::string session_id = js_string(meta.find("sessionId"));
  const std::string title = raw_title.empty() ? "会话 " + session_id : raw_title;
  if (!events.is_array()) return cppan::unexpected(type_error("events is not iterable"));
  std::string html = "<!doctype html>\n<html lang=\"zh-CN\">\n<head>\n<meta charset=\"utf-8\">\n"
      "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">\n"
      "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<title>" + escape_html(title) +
      "</title>\n<style>" + std::string(STYLE) + "</style>\n</head>\n<body>\n<header>dsh-pi · 会话记录\n<h1>" +
      escape_html(title) + "</h1>\n工作目录 · " + escape_html(js_string(meta.find("cwd"))) + "<br>\n会话 · " +
      escape_html(session_id) + "<br>\n创建于 " + time_html(meta.find("createdAt")) + " · 导出于 " +
      time_html(meta.find("exportedAt")) + "\n</header>\n<main>";
  std::vector<std::string> extra;
  std::map<std::string, std::string> calls;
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
      if (kind == "user/message") extra.push_back("<p class=\"muted\">" + escape_html(compaction) + "</p>");
      continue;
    }
    if (kind == "turn/start") {
      const Json* data = event.find("data");
      extra.push_back("<h2>第 " + escape_html(js_string(field(data, "turn"))) + " 轮 · " +
                      time_html(event.find("time")) + "</h2>");
    } else if (kind == "user/message") {
      const Json* data = event.find("data");
      const Json* source = field(data, "source");
      const Json* source_kind = field(source, "kind");
      if (source_kind == nullptr || !source_kind->is_string() || source_kind->as_string() != "user") continue;
      const std::string text = visible_text(field(data, "content"), true);
      if (text.empty()) continue;
      extra.push_back("<article class=\"user\"><strong>用户</strong><pre>" + escape_html(text) + "</pre></article>");
    } else if (kind == "assistant/message") {
      const Json* data = event.find("data");
      const Json* message = field(data, "message");
      const Json* content = field(message, "content");
      const std::string text = visible_text(content, false);
      if (!text.empty()) {
        const bool interrupted = truthy(field(data, "interrupted"));
        extra.push_back("<article><strong>助手" + std::string(interrupted ? " · 已中断" : "") +
                        "</strong><pre>" + escape_html(text) + "</pre></article>");
      }
      if (content != nullptr && content->is_array()) {
        for (const Json& block : content->as_array()) {
          if (!block.is_object()) continue;
          const Json* block_type = block.find("type");
          if (block_type == nullptr || !block_type->is_string() || block_type->as_string() != "tool-call") continue;
          const Json* id = block.find("id");
          const std::string call_name = js_string(block.find("name"));
          const std::string call_id = js_string(id);
          calls[call_id] = call_name;
          extra.push_back(tool_html("工具调用 · " + tool_label(call_name) + " · " + call_id,
                                    js_string(block.find("arguments")), false));
        }
      }
    } else if (kind == "tool/call") {
      const Json* data = event.find("data");
      const Json* call_id_field = field(data, "callId");
      if (call_id_field == nullptr || !call_id_field->is_string() ||
          !transcript_calls.contains(call_id_field->as_string())) continue;
      const std::string call_id = call_id_field->as_string();
      const std::string call_name = js_string(field(data, "name"));
      if (!calls.contains(call_id)) {
        extra.push_back(tool_html("工具调用 · " + tool_label(call_name) + " · " + call_id,
                                  js_string(field(data, "arguments")), false));
      }
      calls[call_id] = call_name;
    } else if (kind == "tool/result") {
      const Json* data = event.find("data");
      const Json* message = field(data, "message");
      const Json* id_field = field(message, "toolCallId");
      const std::string id = id_field != nullptr && id_field->is_string() ? id_field->as_string() : "";
      std::optional<std::string> name;
      if (!id.empty()) {
        const auto found = calls.find(id);
        if (found != calls.end()) { name = found->second; calls.erase(found); }
      }
      const Json* error = field(data, "error");
      std::string detail;
      if (truthy(error) && error->is_object()) {
        std::vector<std::string> parts;
        for (const std::string_view key : {"name", "code", "reason"}) {
          const Json* part = error->find(key);
          if (truthy(part)) parts.push_back(js_string(part));
        }
        std::string joined;
        for (std::size_t index = 0; index < parts.size(); ++index) {
          if (index > 0) joined += " · ";
          joined += parts[index];
        }
        detail = joined + "\n";
      }
      const bool failed = ([&]() {
        const Json* flag = field(message, "isError");
        return flag != nullptr && flag->is_bool() && flag->as_bool();
      })();
      std::string label = failed ? "工具失败" : "工具结果";
      if (name.has_value()) label += " · " + tool_label(*name);
      if (!id.empty()) label += " · " + id;
      const std::string text = visible_text(field(message, "content"), false);
      extra.push_back(tool_html(label, detail + (text.empty() ? std::string("（无文本输出）") : text), failed));
    }
  }
  std::string result = html;
  if (extra.empty()) {
    result += "\n<p>暂无对话记录。</p>";
  } else {
    for (const std::string& item : extra) result += "\n" + item;
  }
  result += "\n</main>\n</body>\n</html>\n";
  return result;
}
}  // namespace session_html
