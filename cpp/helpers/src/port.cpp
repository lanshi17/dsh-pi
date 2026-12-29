// Port of src.terminal.core.helpers (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module helpers;
namespace helpers {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] Json opaque_set() { return Json::object({{"$opaque", Json::string("Set")}}); }
[[nodiscard]] Json js_numbers(Json value) {
  if (value.is_integer()) return Json::real(static_cast<double>(value.as_int()));
  if (value.is_array()) { Json::Array items; for (const Json& item : value.as_array()) items.push_back(js_numbers(item)); return Json::array(std::move(items)); }
  if (value.is_object()) { Json::Object fields; for (const auto& [name, item] : value.as_object()) fields.emplace_back(name, js_numbers(item)); return Json::object(std::move(fields)); }
  return value;
}
[[nodiscard]] const Json* get(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
[[nodiscard]] bool is_string_field(const Json* value) { return value != nullptr && value->is_string(); }
[[nodiscard]] bool field_is(const Json* value, const char* expected) { return value != nullptr && value->is_string() && value->as_string() == expected; }
[[nodiscard]] std::optional<std::uint32_t> decode_utf8(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const auto first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) return std::nullopt;
  std::uint32_t cp = length == 1 ? first : (first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t off = 1; off < length; ++off) {
    const auto next = static_cast<unsigned char>(text[index + off]);
    if ((next & 0xC0) != 0x80) return std::nullopt;
    cp = (cp << 6) | (next & 0x3F);
  }
  index += length;
  return cp;
}
[[nodiscard]] int visible_width(std::string_view text) {
  int width = 0;
  for (std::size_t index = 0; index < text.size();) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { ++index; ++width; continue; }
    if (*cp <= 0x1F || (*cp >= 0x7F && *cp <= 0x9F) || (*cp >= 0x300 && *cp <= 0x36F)) {
    } else if ((*cp >= 0x1100 && *cp <= 0x115F) || (*cp >= 0x2E80 && *cp <= 0xA4CF) ||
               (*cp >= 0xAC00 && *cp <= 0xD7A3) || (*cp >= 0xF900 && *cp <= 0xFAFF) ||
               (*cp >= 0x1F300 && *cp <= 0x1FAFF) || (*cp >= 0xFF00 && *cp <= 0xFF60)) width += 2;
    else width += 1;
    index = next;
  }
  return width;
}
[[nodiscard]] std::string truncate_to_width(std::string_view text, double max_width) {
  if (max_width <= 0.0) return "";
  if (static_cast<double>(visible_width(text)) <= max_width) return std::string(text);
  if (max_width < 2.0) return "…";
  const int allowance = static_cast<int>(std::floor(max_width)) - 1;
  std::string out;
  int width = 0;
  for (std::size_t index = 0; index < text.size();) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { ++index; continue; }
    int glyph_width = 1;
    if ((*cp <= 0x1F || (*cp >= 0x7F && *cp <= 0x9F) || (*cp >= 0x300 && *cp <= 0x36F))) glyph_width = 0;
    else if ((*cp >= 0x1100 && *cp <= 0x115F) || (*cp >= 0x2E80 && *cp <= 0xA4CF) ||
             (*cp >= 0xAC00 && *cp <= 0xD7A3) || (*cp >= 0xF900 && *cp <= 0xFAFF) ||
             (*cp >= 0x1F300 && *cp <= 0x1FAFF) || (*cp >= 0xFF00 && *cp <= 0xFF60)) glyph_width = 2;
    if (width + glyph_width > allowance) break;
    out.append(text, index, next - index);
    width += glyph_width;
    index = next;
  }
  return out + "…";
}
[[nodiscard]] std::string base_cwd() {
  std::error_code ec;
  const char* pwd = std::getenv("PWD");
  if (pwd != nullptr && *pwd != '\0') {
    auto canonical = std::filesystem::path(pwd).lexically_normal();
    if (!ec) return canonical.string();
    auto absolute = std::filesystem::absolute(pwd, ec);
    if (!ec) return absolute.string();
  }
  return std::filesystem::current_path(ec).string();
}
[[nodiscard]] std::string normalize_abs(std::string_view path) {
  std::vector<std::string> parts;
  for (std::size_t start = 0; start <= path.size();) {
    const std::size_t slash = path.find('/', start);
    const std::string seg = slash == std::string_view::npos ? std::string(path.substr(start)) : std::string(path.substr(start, slash - start));
    if (seg == "..") { if (!parts.empty()) parts.pop_back(); }
    else if (!seg.empty() && seg != ".") parts.push_back(seg);
    if (slash == std::string_view::npos) { break; } start = slash + 1;
  }
  std::string out = "/";
  for (std::size_t i = 0; i < parts.size(); ++i) { if (i > 0) out += "/"; out += parts[i]; }
  return out;
}
[[nodiscard]] std::string resolve_path(std::string_view path) {
  if (!path.empty() && path.front() == '/') return normalize_abs(path);
  return normalize_abs(base_cwd() + "/" + std::string(path));
}
[[nodiscard]] std::vector<std::string> segments(std::string_view abs) {
  std::vector<std::string> parts;
  for (std::size_t start = 1; start <= abs.size();) {
    const std::size_t slash = abs.find('/', start);
    std::string seg = slash == std::string_view::npos ? std::string(abs.substr(start)) : std::string(abs.substr(start, slash - start));
    if (!seg.empty()) parts.push_back(std::move(seg));
    if (slash == std::string_view::npos) { break; } start = slash + 1;
  }
  return parts;
}
[[nodiscard]] std::string relative_path(std::string_view from, std::string_view to) {
  const auto pa = segments(resolve_path(from)), pb = segments(resolve_path(to));
  std::size_t common = 0; while (common < pa.size() && common < pb.size() && pa[common] == pb[common]) ++common;
  std::string result;
  for (std::size_t i = common; i < pa.size(); ++i) result += result.empty() ? ".." : "/..";
  for (std::size_t i = common; i < pb.size(); ++i) result += result.empty() ? pb[i] : "/" + pb[i];
  return result;
}
[[nodiscard]] std::string home_directory() {
  const char* home = std::getenv("HOME");
  if (home != nullptr) {
    std::string trimmed(home);
    while (!trimmed.empty() && (trimmed.front() == ' ' || trimmed.front() == '\t' || trimmed.front() == '\n')) trimmed.erase(trimmed.begin());
    while (!trimmed.empty() && (trimmed.back() == ' ' || trimmed.back() == '\t' || trimmed.back() == '\n')) trimmed.pop_back();
    if (!trimmed.empty()) return trimmed;
  }
  const char* profile = std::getenv("USERPROFILE");
  if (profile != nullptr && *profile != '\0') return profile;
  return "/";
}
[[nodiscard]] bool same_primitive(const Json& left, const Json& right) {
  if (left.is_null() && right.is_null()) return true;
  if (left.is_string() && right.is_string()) return left.as_string() == right.as_string();
  if (left.is_number() && right.is_number()) return left.as_number() == right.as_number();
  if (left.is_bool() && right.is_bool()) return left.as_bool() == right.as_bool();
  return false;
}
[[nodiscard]] bool surface_eligible_type(const std::string& type) {
  return type == "system/message" || type == "developer/message" || type == "user/message" || type == "assistant/message" || type == "tool/result";
}
[[nodiscard]] bool is_surface_event(const Json& event) {
  if (event.is_null()) throw type_error("Cannot read properties of null (reading 'type')");
  const Json* type = get(event, "type");
  if (!is_string_field(type) || !surface_eligible_type(type->as_string())) return false;
  return get(event, "surfaceOp") != nullptr;
}
[[nodiscard]] bool is_append_surface(const Json& event) {
  if (!is_surface_event(event)) return false;
  return field_is(get(event, "surfaceOp"), "append");
}
[[nodiscard]] bool is_replacement_surface(const Json& event) {
  if (!is_surface_event(event)) return false;
  return !field_is(get(event, "surfaceOp"), "append");
}
void check_palette_call(const Json& palette, const char* method) {
  if (palette.is_null()) throw type_error(std::string("Cannot read properties of null (reading '") + method + "')");
  throw type_error(std::string("palette.") + method + " is not a function");
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> nextInCycle(const cppan::Json& list, const cppan::Json& current) {
  if (list.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'indexOf')"));
  if (list.is_string()) {
    if (!current.is_string()) return cppan::unexpected(type_error("list.indexOf is not a function"));
    const std::string& text = list.as_string();
    const std::size_t index = text.find(current.as_string());
    if (text.empty()) return opaque_undefined();
    const std::size_t next = (index == std::string::npos ? 0 : (index + 1) % text.size());
    return Json::string(text.substr(next, 1));
  }
  if (!list.is_array()) return cppan::unexpected(type_error("list.indexOf is not a function"));
  const Json::Array& items = list.as_array();
  if (items.empty()) return opaque_undefined();
  long long index = -1;
  for (std::size_t i = 0; i < items.size(); ++i) if (same_primitive(items[i], current)) { index = static_cast<long long>(i); break; }
  const std::size_t next = static_cast<std::size_t>((index + 1) % static_cast<long long>(items.size()));
  return js_numbers(items[next]);
}
[[nodiscard]] cppan::Result<double> computeEditorMaxHeight(double terminalRows) {
  const double rows = std::isfinite(terminalRows) && terminalRows > 0.0 ? terminalRows : 24.0;
  const double comfortable = std::max(6.0, std::min(18.0, rows - 12.0));
  return std::max(3.0, std::min(comfortable, rows - 4.0));
}
[[nodiscard]] cppan::Result<std::string> actionHints(double width, const cppan::Json& palette, const cppan::Json& actions) {
  if (!actions.is_array()) return cppan::unexpected(type_error("actions is not iterable"));
  std::string line;
  for (const Json& action_pair : actions.as_array()) {
    if (!action_pair.is_array() || action_pair.as_array().size() < 2) continue;
    const Json& key_value = action_pair.as_array()[0];
    const Json& action_value = action_pair.as_array()[1];
    if (!key_value.is_string() || !action_value.is_string()) continue;
    const std::string key = key_value.as_string(), action = action_value.as_string();
    const double gap = line.empty() ? 0.0 : 3.0;
    const double size = static_cast<double>(visible_width(key)) + (key.empty() ? 0.0 : 1.0) + static_cast<double>(visible_width(action)) + gap;
    if (size > width) continue;
    if (gap > 0.0) {
      try { check_palette_call(palette, "dim"); } catch (const cppan::PortError& error) { return cppan::unexpected(error); }
    }
    if (!key.empty()) {
      try { check_palette_call(palette, "accent"); } catch (const cppan::PortError& error) { return cppan::unexpected(error); }
    }
    try { check_palette_call(palette, "dim"); } catch (const cppan::PortError& error) { return cppan::unexpected(error); }
    width -= size;
  }
  return line;
}
[[nodiscard]] cppan::Result<std::string> formatCwd(const cppan::Json& cwd, std::string_view home) {
  if (cwd.is_null()) return cppan::unexpected(type_error("The \"paths[0]\" argument must be of type string. Received null"));
  if (!cwd.is_string()) return cppan::unexpected(type_error("The \"paths[0]\" argument must be of type string. Received non-string"));
  const std::string& value = cwd.as_string();
  const std::string rel = relative_path(std::string(home), value);
  if (rel.empty()) return "~";
  if (!rel.empty() && rel.front() == '/') return value;
  if (rel != ".." && !rel.starts_with("../")) return "~/" + rel;
  return value;
}
[[nodiscard]] cppan::Result<std::string> shortenCwd(std::string_view formatted, double budget) {
  if (static_cast<double>(visible_width(formatted)) <= budget) return std::string(formatted);
  const std::size_t first = formatted.find('/', formatted.starts_with('/') ? 1 : 0);
  if (first == std::string_view::npos) return truncate_to_width(formatted, budget);
  const std::size_t last = formatted.rfind('/');
  const std::string head = std::string(formatted.substr(0, first)) + "/…";
  std::size_t start = first;
  while (start <= last) {
    const std::string candidate = head + std::string(formatted.substr(start));
    if (static_cast<double>(visible_width(candidate)) <= budget) return candidate;
    if (start == last) break;
    start = formatted.find('/', start + 1);
    if (start == std::string_view::npos) break;
  }
  const std::string basename(formatted.substr(last + 1));
  if (static_cast<double>(visible_width(basename)) <= budget) return basename;
  return truncate_to_width(basename, budget);
}
[[nodiscard]] cppan::Result<cppan::Json> transcriptToolCallIdsFrom(const cppan::Json& events) {
  if (events.is_null() || (!events.is_array() && !events.is_string())) return cppan::unexpected(type_error("events is not iterable"));
  if (!events.is_array()) return opaque_set();
  for (const Json& event : events.as_array()) {
    try {
      if (!is_append_surface(event)) continue;
      const Json* type = get(event, "type");
      if (!field_is(type, "assistant/message")) continue;
    } catch (const cppan::PortError& error) { return cppan::unexpected(error); }
    const Json* data = get(event, "data");
    if (data == nullptr || data->is_null()) {
      return cppan::unexpected(type_error(data == nullptr ? "Cannot read properties of undefined (reading 'message')" : "Cannot read properties of null (reading 'message')"));
    }
    if (data->is_object()) {
      const Json* message = data->find("message");
      if (message == nullptr || message->is_null()) {
        return cppan::unexpected(type_error(message == nullptr ? "Cannot read properties of undefined (reading 'content')" : "Cannot read properties of null (reading 'content')"));
      }
      if (message->is_object()) {
        const Json* content = message->find("content");
        if (content == nullptr || content->is_null() || !content->is_array()) {
          return cppan::unexpected(type_error("event.data.message.content is not iterable"));
        }
        for (const Json& block : content->as_array()) {
          if (block.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'type')"));
          const Json* block_type = get(block, "type");
          if (field_is(block_type, "tool-call")) { (void)get(block, "id"); }
        }
      } else {
        return cppan::unexpected(type_error("event.data.message.content is not iterable"));
      }
    } else {
      return cppan::unexpected(type_error("event.data.message.content is not iterable"));
    }
  }
  return opaque_set();
}
[[nodiscard]] cppan::Result<cppan::Json> transcriptToolCallIds(const cppan::Json& session) {
  if (session.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'snapshotEvents')"));
  return cppan::unexpected(type_error("session.snapshotEvents is not a function"));
}
[[nodiscard]] cppan::Result<bool> isCompactCheckpoint(const cppan::Json& event) {
  if (event.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'type')"));
  if (!field_is(get(event, "type"), "user/message")) return false;
  const Json* data = get(event, "data");
  if (data == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'source')"));
  if (data->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'source')"));
  const Json* source = data->is_object() ? data->find("source") : nullptr;
  if (source == nullptr || source->is_null() || !source->is_object()) return false;
  const Json* kind = source->find("kind");
  if (!field_is(kind, "compact-checkpoint")) return false;
  try { return is_replacement_surface(event); }
  catch (const cppan::PortError& error) { return cppan::unexpected(error); }
}
[[nodiscard]] cppan::Result<cppan::Json> sessionReferenceCard(const cppan::Json& source) {
  if (source.is_null() || !source.is_object()) return opaque_undefined();
  if (!field_is(get(source, "kind"), "session-reference")) return opaque_undefined();
  const Json* references = get(source, "references");
  if (references == nullptr || !references->is_array()) return opaque_undefined();
  Json::Array labels;
  for (const Json& reference : references->as_array()) {
    if (reference.is_null() || !reference.is_object()) return opaque_undefined();
    const Json* session_id = reference.find("sessionId");
    const Json* label = reference.find("label");
    if (!is_string_field(session_id) || !is_string_field(label)) return opaque_undefined();
    labels.push_back(Json::string(label->as_string() == session_id->as_string() ? session_id->as_string()
                                         : label->as_string() + " (" + session_id->as_string() + ")"));
  }
  return Json::array(std::move(labels));
}
[[nodiscard]] bool is_undefined_marker(const cppan::Json& value) {
  if (!value.is_object() || value.as_object().size() != 1) return false;
  const cppan::Json* marker = value.find("$opaque");
  return marker != nullptr && marker->is_string() && marker->as_string() == "undefined";
}
[[nodiscard]] const cppan::Json* nextInCycleFast(const cppan::Json& list, const cppan::Json& current) {
  if ((list.is_array() || list.is_string() ? (list.is_array() ? list.as_array().empty() : list.as_string().empty())
                                           : false)) return nullptr;
  if (!list.is_null() && !list.is_array() && !list.is_string()) {
    const cppan::Result<cppan::Json> built = nextInCycle(list, current);
    if (!built.has_value()) throw built.error();
    return nullptr;
  }
  if (list.is_array() && list.as_array().empty()) return nullptr;
  if (list.is_string() && list.as_string().empty()) return nullptr;
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = nextInCycle(list, current);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return is_undefined_marker(storage) ? nullptr : &storage;
}
[[nodiscard]] double computeEditorMaxHeightFast(double terminalRows) {
  const double rows = std::isfinite(terminalRows) && terminalRows > 0.0 ? terminalRows : 24.0;
  const double comfortable = std::max(6.0, std::min(18.0, rows - 12.0));
  return std::max(3.0, std::min(comfortable, rows - 4.0));
}
[[nodiscard]] std::string_view actionHintsFast(double width, const cppan::Json& palette, const cppan::Json& actions) {
  if (actions.is_array() && actions.as_array().empty()) return "";
  static thread_local std::string storage;
  const cppan::Result<std::string> built = actionHints(width, palette, actions);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] std::string_view formatCwdFast(const cppan::Json& cwd, std::string_view home) {
  if (cwd.is_string() && cwd.as_string() == home) return "~";
  static thread_local std::string storage;
  const cppan::Result<std::string> built = formatCwd(cwd, home);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] std::string_view shortenCwdFast(std::string_view formatted, double budget) {
  if (formatted.empty()) return "";
  static thread_local std::string storage;
  const cppan::Result<std::string> built = shortenCwd(formatted, budget);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] const cppan::Json* transcriptToolCallIdsFromFast(const cppan::Json& events) {
  if (events.is_array() && events.as_array().empty()) {
    static const cppan::Json value = cppan::Json::object({{"$opaque", cppan::Json::string("Set")}});
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = transcriptToolCallIdsFrom(events);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] bool isCompactCheckpointFast(const cppan::Json& event) {
  if (event.is_object()) {
    const cppan::Json* type = get(event, "type");
    if (type == nullptr || !type->is_string() || type->as_string() != "user/message") return false;
  }
  const cppan::Result<bool> built = isCompactCheckpoint(event);
  if (!built.has_value()) throw built.error();
  return *built;
}
[[nodiscard]] const cppan::Json* sessionReferenceCardFast(const cppan::Json& source) {
  if (!source.is_object()) return nullptr;
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = sessionReferenceCard(source);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return is_undefined_marker(storage) ? nullptr : &storage;
}
}  // namespace helpers
