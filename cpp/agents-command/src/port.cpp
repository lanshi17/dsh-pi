// Port of src.commands.agents-command (ts) as a C++20 module implementation unit; targets C++23.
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
module agents_command;
namespace agents_command {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] std::optional<char32_t> next_cp(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2
                          : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) { ++index; return static_cast<char32_t>(first); }
  char32_t cp = length == 1 ? static_cast<char32_t>(first)
              : static_cast<char32_t>(first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t off = 0; off < length; ++off) {
    const unsigned char next = static_cast<unsigned char>(text[index + off]);
    if (off > 0 && (next & 0xC0) != 0x80) { ++index; return static_cast<char32_t>(first); }
    if (off > 0) cp = (cp << 6) | static_cast<char32_t>(next & 0x3F);
  }
  index += length;
  return cp;
}
[[nodiscard]] std::size_t utf16_len(std::string_view text) {
  std::size_t units = 0, index = 0;
  while (index < text.size()) {
    const auto cp = next_cp(text, index);
    if (!cp.has_value()) break;
    units += *cp >= 0x10000 ? 2 : 1;
  }
  return units;
}
[[nodiscard]] std::string slice_utf16(std::string_view text, std::size_t start, std::size_t end) {
  std::size_t units = 0, index = 0, byte_start = text.size(), byte_end = text.size();
  while (index < text.size()) {
    const std::size_t begin = index;
    const auto cp = next_cp(text, index);
    if (!cp.has_value()) break;
    const std::size_t width = *cp >= 0x10000 ? 2 : 1;
    if (units >= start && byte_start == text.size()) byte_start = begin;
    if (units + width > end) { byte_end = begin; break; }
    units += width;
    byte_end = index;
  }
  if (byte_start == text.size() || end <= start) return "";
  return std::string(text.substr(byte_start, byte_end - byte_start));
}
[[nodiscard]] bool js_truthy(const Json* value) {
  if (value == nullptr || value->is_null()) return false;
  if (value->is_bool()) return value->as_bool();
  if (value->is_number()) return value->as_number() != 0.0 && !std::isnan(value->as_number());
  if (value->is_string()) return !value->as_string().empty();
  return true;
}
[[nodiscard]] std::string js_number(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value < 0 ? "-Infinity" : "Infinity";
  if (value == 0.0) return "0";
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof(buffer), value);
  if (result.ec == std::errc()) return std::string(buffer, result.ptr);
  return "NaN";
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_string()) return value->as_string();
  if (value->is_number()) return js_number(value->as_number());
  if (value->is_array()) {
    std::string out;
    for (std::size_t i = 0; i < value->as_array().size(); ++i) {
      if (i != 0) out.push_back(',');
      const Json& item = value->as_array()[i];
      if (item.is_null()) continue;
      out += js_string(&item);
    }
    return out;
  }
  return "[object Object]";
}
[[nodiscard]] const Json* field(const Json& row, const char* key) {
  return row.is_object() ? row.find(key) : nullptr;
}
[[nodiscard]] std::string short_id(const Json& row) {
  if (row.is_null()) return ""; // caller validates first
  const Json* id = field(row, "id");
  if (id == nullptr) throw type_error("Cannot read properties of undefined (reading 'length')");
  if (id->is_null()) throw type_error("Cannot read properties of null (reading 'length')");
  if (id->is_string()) {
    const std::string& text = id->as_string();
    if (utf16_len(text) <= 8) return text;
    return slice_utf16(text, 0, 8);
  }
  if (id->is_array()) {
    const Json::Array& items = id->as_array();
    if (items.size() <= 8) return js_string(id);
    Json::Array sliced(items.begin(), items.begin() + 8);
    const Json partial = Json::array(std::move(sliced));
    return js_string(&partial);
  }
  throw type_error("id.slice is not a function");
}
[[nodiscard]] const Json* first_non_nullish(const Json& row, const char* a, const char* b, const char* c) {
  for (const char* key : {a, b, c}) {
    const Json* value = field(row, key);
    if (value != nullptr && !value->is_null()) return value;
  }
  return nullptr;
}
[[nodiscard]] std::string render_row(const Json& row) {
  if (row.is_null()) throw type_error("Cannot read properties of null (reading 'kind')");
  const Json* kind = field(row, "kind");
  const bool is_child = kind != nullptr && kind->is_string() && kind->as_string() == "child";
  if (!is_child) {
    const std::string id = short_id(row);
    return "  ! " + id + " · " + js_string(field(row, "mode"));
  }
  const Json* name_value = first_non_nullish(row, "path", "name", "label");
  const std::string name = name_value != nullptr ? js_string(name_value) : short_id(row);
  const Json* activity = field(row, "activity");
  const bool running = activity != nullptr && activity->is_string() && activity->as_string() == "running";
  const std::string glyph = running ? "●" : "○";
  const std::string children = js_truthy(field(row, "hasChildren")) ? " · has children" : "";
  return "  " + glyph + " " + name + " · " + js_string(field(row, "mode")) + " · depth " +
         js_string(field(row, "depth")) + children;
}
[[nodiscard]] std::string help_text() {
  return "dsh-pi subagent controls:\n"
         "  /dsh-agents                      list the recursive roster\n"
         "  /dsh-agents list --live          list only running children\n"
         "  /dsh-agents send <name|id> <text>  steer a worker (starts it when idle)\n"
         "  /dsh-agents interrupt <name|id>    cancel its current run\n"
         "  /dsh-agents interrupt --all        cancel every running child\n"
         "  /dsh-agents show <name|id>         print one roster row in detail\n"
         "  /dsh-agents help\n"
         "\n"
         "Names may be a full path such as reviewer/checker. Interrupting needs exact ancestor authority,\n"
         "which this session has for its own subagent tree.";
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> formatRoster(const cppan::Json& rows, const cppan::Json& label) {
  try {
    const bool running_label = label.is_string() && label.as_string() == "running";
    if (rows.is_null()) throw type_error("Cannot read properties of null (reading 'length')");
    std::optional<Json> length_value;
    std::size_t array_size = 0;
    bool has_array = false;
    bool zero_length = false;
    bool is_string = rows.is_string();
    if (rows.is_array()) {
      has_array = true;
      array_size = rows.as_array().size();
      zero_length = array_size == 0;
      length_value = Json::real(static_cast<double>(array_size));
    } else if (is_string) {
      const std::size_t length = utf16_len(rows.as_string());
      zero_length = length == 0;
      length_value = Json::real(static_cast<double>(length));
    } else if (rows.is_object()) {
      const Json* length = rows.find("length");
      if (length != nullptr) {
        length_value = *length;
        zero_length = length->is_number() && length->as_number() == 0.0;
      }
    }
    if (zero_length) return running_label ? "No running subagents." : "No subagents in this session.";
    const std::string heading = std::string(running_label ? "Running subagents" : "Subagents") + " (" +
        js_string(length_value.has_value() ? &*length_value : nullptr) + "):";
    std::vector<std::string> lines;
    lines.push_back(heading);
    if (has_array) {
      for (const Json& row : rows.as_array()) lines.push_back(render_row(row));
    } else if (is_string) {
      const std::string& text = rows.as_string();
      std::size_t index = 0;
      while (index < text.size()) {
        const std::size_t begin = index;
        const auto cp = next_cp(text, index);
        if (!cp.has_value()) break;
        (void)cp;
        const std::string ch = text.substr(begin, index - begin);
        // A string iteration yields primitive characters without an id property.
        (void)ch;
        throw type_error("Cannot read properties of undefined (reading 'length')");
      }
    } else {
      throw type_error("rows is not iterable");
    }
    std::string out;
    for (std::size_t i = 0; i < lines.size(); ++i) {
      if (i != 0) out.push_back('\n');
      out += lines[i];
    }
    return out;
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<std::string> agentsHelp() {
  return help_text();
}
}  // namespace agents_command
