// Port of src.tools.custom-commands (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module custom_commands;
namespace custom_commands {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] const Json* get(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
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
[[nodiscard]] std::string slice_prefix_utf16(std::string_view text, double end_value) {
  const std::size_t length = utf16_length(text);
  double end = std::trunc(end_value);
  if (std::isnan(end)) end = 0.0;
  std::size_t limit = 0;
  if (end < 0.0) {
    const double candidate = static_cast<double>(length) + end;
    limit = candidate > 0.0 ? static_cast<std::size_t>(candidate) : 0;
  } else {
    limit = end >= static_cast<double>(length) ? length : static_cast<std::size_t>(end);
  }
  std::size_t cursor = 0;
  std::size_t consumed = 0;
  std::size_t end_byte = 0;
  while (cursor < text.size()) {
    const std::size_t begin = cursor;
    std::size_t next = begin;
    const auto cp = decode_utf8(text, next);
    const std::size_t width = !cp.has_value() ? 1 : (*cp > 0xFFFF ? 2 : 1);
    if (!cp.has_value()) next = begin + 1;
    if (consumed + width > limit) { cursor = begin; break; }
    consumed += width;
    cursor = next;
    end_byte = cursor;
  }
  return std::string(text.substr(0, end_byte));
}
[[nodiscard]] double number_value(const Json* value, double fallback) {
  if (value == nullptr || value->is_null()) return fallback;
  if (value->is_bool()) return value->as_bool() ? 1.0 : 0.0;
  if (value->is_number()) return value->as_number();
  if (value->is_string()) {
    const std::string trimmed = trim_ws(value->as_string());
    if (trimmed.empty()) return 0.0;
    char* end = nullptr;
    const double parsed = std::strtod(trimmed.c_str(), &end);
    if (end == trimmed.c_str() || *end != '\0') return fallback;
    return parsed;
  }
  return fallback;
}
[[nodiscard]] std::vector<std::string> split_positions(std::string_view args) {
  std::vector<std::string> positions;
  std::size_t index = 0;
  while (index < args.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(args, next);
    if (cp.has_value() && is_ws(*cp)) { index = next; continue; }
    if (!cp.has_value()) { ++index; continue; }
    const std::size_t start = index;
    index = next;
    while (index < args.size()) {
      std::size_t probe = index;
      const auto current = decode_utf8(args, probe);
      if (!current.has_value()) { ++index; continue; }
      if (is_ws(*current)) break;
      index = probe;
    }
    positions.emplace_back(std::string(args.substr(start, index - start)));
  }
  return positions;
}
[[nodiscard]] std::string replace_positions(std::string_view body, const std::vector<std::string>& positions) {
  std::string out;
  for (std::size_t i = 0; i < body.size();) {
    if (body[i] == '$' && i + 1 < body.size() && body[i + 1] >= '1' && body[i + 1] <= '9') {
      const std::size_t slot = static_cast<std::size_t>(body[i + 1] - '1');
      if (slot < positions.size()) out += positions[slot];
      i += 2;
      continue;
    }
    out.push_back(body[i]);
    ++i;
  }
  return out;
}
[[nodiscard]] std::optional<std::pair<std::size_t, std::size_t>> find_literal(std::string_view text, std::size_t from,
                                                                             std::string_view literal) {
  const std::size_t pos = text.find(literal, from);
  if (pos == std::string_view::npos) return std::nullopt;
  return std::pair<std::size_t, std::size_t>{pos, pos + literal.size()};
}
[[nodiscard]] std::optional<std::pair<std::size_t, std::size_t>> find_template(std::string_view text, std::size_t from) {
  std::size_t pos = text.find("{{", from);
  while (pos != std::string_view::npos) {
    std::size_t cursor = skip_ws(text, pos + 2);
    bool word = false;
    if (text.substr(cursor, 9) == "arguments") { cursor += 9; word = true; }
    else if (text.substr(cursor, 4) == "args") { cursor += 4; word = true; }
    if (word) {
      const std::size_t after = skip_ws(text, cursor);
      if (text.substr(after, 2) == "}}") return std::pair<std::size_t, std::size_t>{pos, after + 2};
    }
    pos = text.find("{{", pos + 1);
  }
  return std::nullopt;
}
template <typename Matcher>
[[nodiscard]] std::string replace_js(std::string_view text, std::string_view replacement, Matcher matcher) {
  std::string out;
  std::size_t search = 0;
  while (true) {
    const auto match = matcher(text, search);
    if (!match.has_value()) { out.append(text.substr(search)); break; }
    const auto [start, end] = *match;
    out.append(text.substr(search, start - search));
    const std::string_view matched = text.substr(start, end - start);
    const std::string_view before = text.substr(0, start);
    const std::string_view after = text.substr(end);
    for (std::size_t i = 0; i < replacement.size(); ++i) {
      if (replacement[i] == '$' && i + 1 < replacement.size()) {
        const char code = replacement[i + 1];
        if (code == '$') { out.push_back('$'); ++i; continue; }
        if (code == '&') { out.append(matched); ++i; continue; }
        if (code == '`') { out.append(before); ++i; continue; }
        if (code == '\'') { out.append(after); ++i; continue; }
      }
      out.push_back(replacement[i]);
    }
    search = end;
  }
  return out;
}
[[nodiscard]] bool has_placeholder(std::string_view body) {
  if (body.find("$ARGUMENTS") != std::string_view::npos) return true;
  for (std::size_t i = 0; i + 1 < body.size(); ++i) {
    if (body[i] == '$' && body[i + 1] >= '1' && body[i + 1] <= '9') return true;
  }
  return find_template(body, 0).has_value();
}
[[nodiscard]] bool is_absolute(std::string_view path) { return !path.empty() && path.front() == '/'; }
[[nodiscard]] std::string normalize_posix(std::string_view path) {
  const bool absolute = is_absolute(path);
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
[[nodiscard]] std::string resolve_posix(std::string_view base, std::string_view path) {
  if (is_absolute(path)) return normalize_posix(path);
  if (base.empty()) return normalize_posix(path);
  std::string combined(base);
  combined.push_back('/');
  combined.append(path);
  return normalize_posix(combined);
}
[[nodiscard]] std::string home_directory() {
  const char* home = std::getenv("HOME");
  if (home != nullptr) {
    const std::string trimmed = trim_ws(home);
    if (!trimmed.empty()) return trimmed;
  }
  const char* profile = std::getenv("USERPROFILE");
  if (profile != nullptr) {
    const std::string trimmed = trim_ws(profile);
    if (!trimmed.empty()) return trimmed;
  }
  return "/";
}
[[nodiscard]] cppan::Result<std::string> expand_home_path(const Json* value) {
  if (value == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'startsWith')"));
  if (value->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'startsWith')"));
  if (!value->is_string()) return cppan::unexpected(type_error("path.startsWith is not a function"));
  const std::string& path = value->as_string();
  if (path == "~") return home_directory();
  if (path.starts_with("~/") || path.starts_with("~\\")) {
    return resolve_posix(home_directory(), std::string_view(path).substr(2));
  }
  return path;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> commandRoots(const cppan::Json& config, std::string_view cwd) {
  if (config.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'userCommandsDir')"));
  }
  const auto user_expanded = expand_home_path(get(config, "userCommandsDir"));
  if (!user_expanded.has_value()) return cppan::unexpected(user_expanded.error());
  const auto project_expanded = expand_home_path(get(config, "projectCommandsDir"));
  if (!project_expanded.has_value()) return cppan::unexpected(project_expanded.error());
  const std::string user_dir = is_absolute(*user_expanded)
    ? *user_expanded
    : resolve_posix(home_directory(), *user_expanded);
  const std::string project_dir = resolve_posix(cwd, *project_expanded);
  Json::Object project;
  project.emplace_back("scope", Json::string("project"));
  project.emplace_back("dir", Json::string(project_dir));
  Json::Object user;
  user.emplace_back("scope", Json::string("user"));
  user.emplace_back("dir", Json::string(user_dir));
  Json::Array out;
  out.push_back(Json::object(std::move(project)));
  out.push_back(Json::object(std::move(user)));
  return Json::array(std::move(out));
}
[[nodiscard]] cppan::Result<std::string> expandCommandBody(std::string_view body, std::string_view rawInput,
                                                           const cppan::Json& limits) {
  if (limits.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'maxArgChars')"));
  }
  const double max_arg_chars = number_value(get(limits, "maxArgChars"), 2000.0);
  const double max_body_chars = number_value(get(limits, "maxBodyChars"), 32000.0);
  const std::string args = slice_prefix_utf16(trim_ws(rawInput), max_arg_chars);
  const std::vector<std::string> positions = args.empty() ? std::vector<std::string>{} : split_positions(args);
  const bool placeholder = has_placeholder(body);
  std::string text = replace_positions(body, positions);
  text = replace_js(text, args, [](std::string_view candidate, std::size_t from) {
    return find_literal(candidate, from, "$ARGUMENTS");
  });
  text = replace_js(text, args, find_template);
  if (!placeholder && !args.empty()) text += "\n\nArguments: " + args;
  return slice_prefix_utf16(trim_ws(text), max_body_chars);
}
}  // namespace custom_commands
