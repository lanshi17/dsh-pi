// Port of src.evolution.targets (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <limits>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module targets;
namespace targets {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] cppan::PortError plain_error(std::string m) { return cppan::PortError{"Error", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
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
[[nodiscard]] double js_to_number(const Json* value) {
  if (value == nullptr) return std::numeric_limits<double>::quiet_NaN();
  if (value->is_null()) return 0.0;
  if (value->is_bool()) return value->as_bool() ? 1.0 : 0.0;
  if (value->is_number()) return value->as_number();
  if (value->is_string()) {
    const std::string& str = value->as_string();
    std::size_t start = 0, end = str.size();
    auto ws = [](char ch) { return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\v' || ch == '\f'; };
    while (start < end && ws(str[start])) ++start;
    while (end > start && ws(str[end - 1])) --end;
    const std::string trimmed = str.substr(start, end - start);
    if (trimmed.empty()) return 0.0;
    char* finish = nullptr;
    const double parsed = std::strtod(trimmed.c_str(), &finish);
    if (finish != nullptr && *finish == '\0') return parsed;
    return std::numeric_limits<double>::quiet_NaN();
  }
  return std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] const Json* field(const Json& value, const char* key) {
  return value.is_object() ? value.find(key) : nullptr;
}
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
[[nodiscard]] bool is_ws_cp(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 ||
         cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 ||
         cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] std::string trim_js(std::string_view text) {
  std::size_t start = 0, end = text.size();
  while (start < end) {
    std::size_t probe = start;
    const auto cp = next_cp(text, probe);
    if (!cp.has_value() || !is_ws_cp(static_cast<std::uint32_t>(*cp))) break;
    start = probe;
  }
  while (end > start) {
    std::size_t begin = end - 1;
    while (begin > start && (static_cast<unsigned char>(text[begin]) & 0xC0) == 0x80) --begin;
    std::size_t probe = begin;
    const auto cp = next_cp(text, probe);
    if (!cp.has_value() || probe != end || !is_ws_cp(static_cast<std::uint32_t>(*cp))) break;
    end = begin;
  }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] std::string json_quote(std::string_view text) {
  std::string out;
  out.push_back('"');
  constexpr const char* HEX = "0123456789abcdef";
  for (char ch : text) {
    const unsigned char byte = static_cast<unsigned char>(ch);
    if (ch == '"') out += "\\\"";
    else if (ch == '\\') out += "\\\\";
    else if (ch == '\b') out += "\\b";
    else if (ch == '\f') out += "\\f";
    else if (ch == '\n') out += "\\n";
    else if (ch == '\r') out += "\\r";
    else if (ch == '\t') out += "\\t";
    else if (byte < 0x20) {
      out += "\\u00";
      out.push_back(HEX[byte >> 4]);
      out.push_back(HEX[byte & 0x0F]);
    } else {
      out.push_back(ch);
    }
  }
  out.push_back('"');
  return out;
}
[[nodiscard]] bool is_safe_relative(std::string_view path) {
  if (path.empty() || utf16_len(path) > 512 || path.front() == '/' || path.find('\\') != std::string_view::npos) return false;
  std::size_t index = 0;
  while (index < path.size()) {
    const std::size_t begin = index;
    const auto cp = next_cp(path, index);
    if (!cp.has_value()) break;
    (void)begin;
    if (static_cast<std::uint32_t>(*cp) <= 0x1F || static_cast<std::uint32_t>(*cp) == 0x7F) return false;
  }
  std::vector<std::string_view> segments;
  std::size_t start = 0;
  for (std::size_t i = 0; i <= path.size(); ++i) {
    if (i == path.size() || path[i] == '/') {
      const std::string_view segment = path.substr(start, i - start);
      if (segment.empty() || segment == "." || segment == "..") return false;
      segments.push_back(segment);
      start = i + 1;
    }
  }
  if (path.size() >= 2 && ((path[0] >= 'A' && path[0] <= 'Z') || (path[0] >= 'a' && path[0] <= 'z')) && path[1] == ':') return false;
  return true;
}
[[nodiscard]] std::string normalize_posix(std::string_view path) {
  const bool absolute = !path.empty() && path.front() == '/';
  std::vector<std::string> segments;
  for (std::size_t start = 0; start <= path.size();) {
    const std::size_t slash = path.find('/', start);
    const std::string seg = slash == std::string_view::npos
        ? std::string(path.substr(start))
        : std::string(path.substr(start, slash - start));
    if (seg == "..") {
      if (!segments.empty() && segments.back() != "..") segments.pop_back();
      else if (!absolute) segments.push_back("..");
    } else if (!seg.empty() && seg != ".") {
      segments.push_back(seg);
    }
    if (slash == std::string_view::npos) break;
    start = slash + 1;
  }
  if (absolute) {
    std::string out = "/";
    for (std::size_t i = 0; i < segments.size(); ++i) {
      if (i != 0) out.push_back('/');
      out += segments[i];
    }
    return out;
  }
  if (segments.empty()) return ".";
  std::string out;
  for (std::size_t i = 0; i < segments.size(); ++i) {
    if (i != 0) out.push_back('/');
    out += segments[i];
  }
  return out;
}
[[nodiscard]] std::string resolve_path(std::string_view path) {
  if (!path.empty() && path.front() == '/') return normalize_posix(path);
  std::string cwd;
  try { cwd = std::filesystem::current_path().string(); } catch (...) { cwd = "/"; }
  cwd.push_back('/');
  cwd.append(path);
  return normalize_posix(cwd);
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> fileLimits(const cppan::Json& config) {
  try {
    if (config.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'evolutionMaxFiles')"));
    const auto value = [&](const char* key) -> Json {
      const Json* found = field(config, key);
      return found == nullptr ? opaque_undefined() : js_numbers(*found);
    };
    Json::Object out;
    out.emplace_back("maxFiles", value("evolutionMaxFiles"));
    out.emplace_back("maxBytes", value("evolutionMaxBytes"));
    out.emplace_back("maxFileBytes", value("evolutionMaxFileBytes"));
    return Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<bool> isSafeRelativeFile(std::string_view path) {
  return is_safe_relative(path);
}
[[nodiscard]] cppan::Result<std::map<std::string, std::string>> validateCandidateFiles(const cppan::Json& kind, const cppan::Json& raw, const cppan::Json& limits) {
  try {
    if (!raw.is_object()) {
      return cppan::unexpected(plain_error("candidate files must be a JSON object mapping paths to UTF-8 strings"));
    }
    const Json::Object& entries = raw.as_object();
    if (entries.empty()) return cppan::unexpected(plain_error("candidate files must not be empty"));
    if (limits.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'maxFiles')"));
    const Json* max_files = field(limits, "maxFiles");
    const double max_files_number = js_to_number(max_files);
    if (!(static_cast<double>(entries.size()) > max_files_number)) {
      // Continue when the comparison is false (including NaN).
    } else {
      return cppan::unexpected(plain_error("candidate has " + std::to_string(entries.size()) + " files, above the " +
          js_string(max_files) + "-file limit"));
    }
    const bool is_prompt = kind.is_string() && (kind.as_string() == "prompt" || kind.as_string() == "command");
    const bool is_skill = kind.is_string() && kind.as_string() == "skill";
    const Json* max_file_bytes = field(limits, "maxFileBytes");
    const Json* max_bytes = field(limits, "maxBytes");
    std::map<std::string, std::string> files;
    long long total_bytes = 0;
    for (const auto& [raw_path, value] : entries) {
      if (!value.is_string()) {
        return cppan::unexpected(plain_error("candidate file " + raw_path + " must be a string"));
      }
      if (is_prompt) {
        if (raw_path != "PROMPT.md") {
          return cppan::unexpected(plain_error(std::string(kind.as_string()) +
              " candidates must use the single file key \"PROMPT.md\""));
        }
        const std::string trimmed = trim_js(value.as_string());
        if (trimmed.empty()) return cppan::unexpected(plain_error("candidate prompt text must not be empty"));
      } else if (!is_safe_relative(raw_path)) {
        return cppan::unexpected(plain_error("candidate path " + json_quote(raw_path) + " is not a safe relative POSIX path"));
      }
      const long long bytes = static_cast<long long>(value.as_string().size());
      const double max_file = js_to_number(max_file_bytes);
      if (static_cast<double>(bytes) > max_file) {
        return cppan::unexpected(plain_error("candidate file " + raw_path + " is " + std::to_string(bytes) +
            " bytes, above the " + js_string(max_file_bytes) + "-byte limit"));
      }
      total_bytes += bytes;
      const double max_total = js_to_number(max_bytes);
      if (static_cast<double>(total_bytes) > max_total) {
        return cppan::unexpected(plain_error("candidate bundle exceeds the " + js_string(max_bytes) + "-byte limit"));
      }
      files[raw_path] = value.as_string();
    }
    if (is_skill && files.find("SKILL.md") == files.end()) {
      return cppan::unexpected(plain_error("skill candidates must include SKILL.md"));
    }
    return files;
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<std::string> skillFilePath(std::string_view directory, std::string_view relativePath) {
  if (!is_safe_relative(relativePath)) {
    return cppan::unexpected(plain_error("unsafe skill file path " + json_quote(relativePath)));
  }
  const std::string root = resolve_path(directory);
  std::string combined = root;
  if (combined.empty() || combined.back() != '/') combined.push_back('/');
  combined += relativePath;
  const std::string path = normalize_posix(combined);
  bool inside = false;
  if (root == "/") inside = path.starts_with("/") && path.size() > 1;
  else inside = path.starts_with(root + "/");
  if (!inside) {
    return cppan::unexpected(plain_error("skill file path escapes " + std::string(directory)));
  }
  return path;
}
}  // namespace targets
