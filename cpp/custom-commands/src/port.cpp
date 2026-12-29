// Port of src.tools.custom-commands (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <cstddef>
#include <algorithm>
#include <fstream>
#include <filesystem>
#include <iterator>
#include <optional>
#include <string>
#include <map>
#include <unordered_set>
#include <vector>
#include <cstdint>
#include <cstdlib>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include <cstdint>
#include <cstring>
#include <functional>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
#include "cppan/custom_commands_support.hpp"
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
[[nodiscard]] cppan::Result<std::string> expand_home_path(const Json* value, std::string_view home) {
  if (value == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'startsWith')"));
  if (value->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'startsWith')"));
  if (!value->is_string()) return cppan::unexpected(type_error("path.startsWith is not a function"));
  const std::string& path = value->as_string();
  if (path == "~") return std::string(home);
  if (path.starts_with("~/") || path.starts_with("~\\")) {
    return resolve_posix(std::string(home), std::string_view(path).substr(2));
  }
  return path;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> commandRoots(const cppan::Json& config, std::string_view cwd, std::string_view home) {
  if (config.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'userCommandsDir')"));
  }
  const auto user_expanded = expand_home_path(get(config, "userCommandsDir"), home);
  if (!user_expanded.has_value()) return cppan::unexpected(user_expanded.error());
  const auto project_expanded = expand_home_path(get(config, "projectCommandsDir"), home);
  if (!project_expanded.has_value()) return cppan::unexpected(project_expanded.error());
  const std::string user_dir = is_absolute(*user_expanded)
    ? *user_expanded
    : resolve_posix(std::string(home), *user_expanded);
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
namespace {
using cppan::Json;
[[nodiscard]] std::string cc_trim(std::string_view text) {
  std::size_t start = 0, end = text.size();
  while (start < end) {
    const unsigned char c = static_cast<unsigned char>(text[start]);
    if (c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f' || c == '\v') ++start; else break;
  }
  while (end > start) {
    const unsigned char c = static_cast<unsigned char>(text[end - 1]);
    if (c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f' || c == '\v') --end; else break;
  }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] std::string cc_utf16_prefix(const std::string& text, std::size_t limit_units) {
  std::size_t units = 0, index = 0;
  while (index < text.size()) {
    const unsigned char first = static_cast<unsigned char>(text[index]);
    const std::size_t len = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 1;
    const std::size_t add = len == 4 ? 2 : 1;
    if (units + add > limit_units) break;
    units += add;
    index += len;
  }
  return text.substr(0, index);
}
[[nodiscard]] bool cc_valid_name(const std::string& name) {
  if (name.empty() || name.size() > 48) return false;
  if (!((name[0] >= 'a' && name[0] <= 'z') || (name[0] >= '0' && name[0] <= '9'))) return false;
  for (char ch : name) if (!((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '_' || ch == '-')) return false;
  return true;
}
[[nodiscard]] std::string lower_ascii(std::string value) { for (char& ch : value) if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch + 32); return value; }
[[nodiscard]] std::string strip_quotes(std::string value) {
  if (!value.empty() && (value.front() == '"' || value.front() == '\'')) value.erase(value.begin());
  if (!value.empty() && (value.back() == '"' || value.back() == '\'')) value.pop_back();
  return value;
}
struct Frontmatter { std::map<std::string, std::string> meta; std::string body; };
[[nodiscard]] Frontmatter split_frontmatter(std::string content) {
  Frontmatter out;
  if (content.size() >= 3 && static_cast<unsigned char>(content[0]) == 0xEF && static_cast<unsigned char>(content[1]) == 0xBB && static_cast<unsigned char>(content[2]) == 0xBF) content.erase(0, 3);
  // match ^---\r?\n([\s\S]*?)\r?\n---\r?\n?
  std::size_t pos = 0;
  if (content.rfind("---", 0) != 0) { out.body = content; return out; }
  std::size_t line_end = content.find('\n');
  if (line_end == std::string::npos) { out.body = content; return out; }
  std::size_t first_line_end = line_end;
  if (first_line_end > 0 && content[first_line_end - 1] == '\r') --first_line_end;
  if (content.substr(0, first_line_end) != "---") { out.body = content; return out; }
  std::size_t meta_start = line_end + 1;
  std::size_t search = meta_start;
  while (true) {
    std::size_t close = content.find("---", search);
    if (close == std::string::npos) { out.body = content; return out; }
    // must be at line start
    const bool at_line = close == meta_start || content[close - 1] == '\n';
    if (!at_line) { search = close + 1; continue; }
    std::size_t end_meta = close;
    if (end_meta > meta_start && content[end_meta - 1] == '\n') --end_meta;
    if (end_meta > meta_start && content[end_meta - 1] == '\r') --end_meta;
    const std::size_t after = close + 3;
    std::size_t body_start = after;
    if (body_start < content.size() && content[body_start] == '\r') ++body_start;
    if (body_start < content.size() && content[body_start] == '\n') ++body_start;
    const std::string meta_block = content.substr(meta_start, end_meta - meta_start);
    std::size_t line_start = 0;
    while (line_start <= meta_block.size()) {
      std::size_t nl = meta_block.find('\n', line_start);
      std::string line = meta_block.substr(line_start, (nl == std::string::npos ? meta_block.size() : nl) - line_start);
      if (!line.empty() && line.back() == '\r') line.pop_back();
      const std::string trimmed = cc_trim(line);
      // /^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/
      std::size_t i = 0;
      if (!trimmed.empty() && ((trimmed[0] >= 'A' && trimmed[0] <= 'Z') || (trimmed[0] >= 'a' && trimmed[0] <= 'z'))) {
        i = 1;
        while (i < trimmed.size() && ((trimmed[i] >= 'A' && trimmed[i] <= 'Z') || (trimmed[i] >= 'a' && trimmed[i] <= 'z') || (trimmed[i] >= '0' && trimmed[i] <= '9') || trimmed[i] == '_' || trimmed[i] == '-')) ++i;
        std::size_t colon = i;
        while (colon < trimmed.size() && (trimmed[colon] == ' ' || trimmed[colon] == '\t')) ++colon;
        if (colon < trimmed.size() && trimmed[colon] == ':') {
          const std::string key = lower_ascii(trimmed.substr(0, i));
          std::string value = trimmed.substr(colon + 1);
          value = strip_quotes(cc_trim(value));
          out.meta[key] = value;
        }
      }
      if (nl == std::string::npos) break;
      line_start = nl + 1;
    }
    out.body = content.substr(body_start);
    return out;
  }
}
}  // namespace

[[nodiscard]] cppan::Result<cppan::Json> readCommandFile(std::string_view file, const cppan::Json& scope, const cppan::Json& logger, const cppan::Json& options) {
  (void)logger;
  try {
    const std::string file_text(file);
    double max_bytes = 64000.0;
    double max_body = 32000.0;
    std::string prefix = "dsh-";
    if (options.is_object()) {
      const Json* mb = options.find("maxBytes"); if (mb != nullptr && mb->is_number()) max_bytes = mb->as_number();
      const Json* mbc = options.find("maxBodyChars"); if (mbc != nullptr && mbc->is_number()) max_body = mbc->as_number();
      const Json* pf = options.find("prefix"); if (pf != nullptr && pf->is_string()) prefix = pf->as_string();
    }
    std::ifstream input(file_text, std::ios::binary);
    if (!input) return Json::object({{"$opaque", Json::string("undefined")}});
    std::string content((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
    if (static_cast<double>(content.size()) > max_bytes) return Json::object({{"$opaque", Json::string("undefined")}});
    Frontmatter fm = split_frontmatter(content);
    std::string base = file_text;
    const std::size_t sep = base.find_last_of("/\\");
    if (sep != std::string::npos) base = base.substr(sep + 1);
    if (base.size() >= 3 && lower_ascii(base.substr(base.size() - 3)) == ".md") base.erase(base.size() - 3);
    std::string raw;
    auto meta_name = fm.meta.find("name");
    raw = lower_ascii(cc_trim(meta_name != fm.meta.end() ? meta_name->second : base));
    if (!cc_valid_name(raw)) return Json::object({{"$opaque", Json::string("undefined")}});
    const std::string trimmed = cc_trim(fm.body);
    if (trimmed.empty()) return Json::object({{"$opaque", Json::string("undefined")}});
    if (static_cast<double>(dshfs::utf16_length(trimmed)) > max_body) return Json::object({{"$opaque", Json::string("undefined")}});
    std::string first_line;
    {
      std::size_t start = 0;
      while (start <= trimmed.size()) {
        std::size_t nl = trimmed.find('\n', start);
        std::string line = trimmed.substr(start, (nl == std::string::npos ? trimmed.size() : nl) - start);
        line = cc_trim(line);
        if (!line.empty() && !(line.size() >= 3 && line.compare(0, 3, "```") == 0)) { first_line = line; break; }
        if (nl == std::string::npos) break;
        start = nl + 1;
      }
    }
    std::string described;
    auto meta_desc = fm.meta.find("description");
    if (meta_desc != fm.meta.end()) described = cc_trim(meta_desc->second);
    std::string description;
    if (!described.empty()) description = described;
    else {
      std::size_t i = 0;
      while (i < first_line.size() && first_line[i] == '#') ++i;
      while (i < first_line.size() && (first_line[i] == ' ' || first_line[i] == '\t')) ++i;
      description = cc_trim(first_line.substr(i));
    }
    description = cc_utf16_prefix(description, 160);
    if (description.empty()) description = "Run the " + raw + " prompt.";
    const std::string scope_text = scope.is_string() ? scope.as_string() : "";
    Json::Object out;
    out.emplace_back("name", Json::string(raw));
    out.emplace_back("command", Json::string(prefix + raw));
    out.emplace_back("description", Json::string(description));
    out.emplace_back("body", Json::string(trimmed));
    out.emplace_back("path", Json::string(file_text));
    out.emplace_back("scope", Json::string(scope_text));
    return Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}


namespace {
using cppan::Json;
[[nodiscard]] Json merge_prompt_commands(const Json& config, const Json& logger, const std::string& cwd, bool detailed) {
  const auto roots_result = commandRoots(config, cwd, dshfs::home_directory());
  if (!roots_result.has_value()) throw cppan::PortError{roots_result.error().type, roots_result.error().message};
  Json limits = Json::object();
  if (config.is_object()) {
    Json::Object fields;
    if (const Json* prefix = config.find("promptCommandPrefix")) fields.emplace_back("prefix", *prefix);
    if (const Json* mb = config.find("customCommandMaxBytes")) fields.emplace_back("maxBytes", *mb);
    if (const Json* mbc = config.find("customCommandMaxBodyChars")) fields.emplace_back("maxBodyChars", *mbc);
    limits = Json::object(std::move(fields));
  }
  Json::Array items;
  Json::Array all;
  std::vector<std::string> contributing;
  std::unordered_set<std::string> claimed;
  for (const Json& root : roots_result->as_array()) {
    const std::string scope = root.is_object() && root.find("scope") != nullptr ? root.find("scope")->as_string() : "";
    const std::string dir = root.is_object() && root.find("dir") != nullptr ? root.find("dir")->as_string() : "";
    std::error_code ec;
    if (!std::filesystem::is_directory(dir, ec)) continue;
    std::vector<std::string> entries;
    std::filesystem::directory_iterator it(dir, ec);
    if (ec) continue;
    for (; it != std::filesystem::directory_iterator(); it.increment(ec)) {
      if (ec) break;
      entries.push_back(it->path().filename().string());
    }
    std::sort(entries.begin(), entries.end());
    Json::Array loaded;
    for (const std::string& entry : entries) {
      if (entry.empty() || entry[0] == '.') continue;
      std::string lower = entry;
      for (char& ch : lower) if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch + 32);
      if (lower.size() < 3 || lower.compare(lower.size() - 3, 3, ".md") != 0) continue;
      const std::string file = dshfs::resolve_parts({dir, entry});
      const auto parsed = readCommandFile(file, Json::string(scope), logger, limits);
      if (!parsed.has_value()) throw cppan::PortError{parsed.error().type, parsed.error().message};
      if (!parsed->is_object() || parsed->find("$opaque") != nullptr) continue;
      loaded.push_back(*parsed);
    }
    for (const Json& item : loaded) {
      const Json* command_field = item.is_object() ? item.find("command") : nullptr;
      const std::string key = command_field != nullptr && command_field->is_string() ? command_field->as_string() : "";
      const bool shadowed = claimed.count(key) != 0;
      claimed.insert(key);
      Json::Object row;
      for (const auto& [name, value] : item.as_object()) row.emplace_back(name, value);
      const Json* path_field = item.is_object() ? item.find("path") : nullptr;
      const std::string source_path = path_field != nullptr && path_field->is_string() ? path_field->as_string() : "";
      Json::Object source;
      source.emplace_back("provider", Json::string(scope));
      source.emplace_back("path", Json::string(source_path));
      source.emplace_back("level", Json::string(scope));
      row.emplace_back("_source", Json::object(std::move(source)));
      row.emplace_back("shadowed", Json::boolean(shadowed));
      const Json row_json = Json::object(std::move(row));
      all.push_back(row_json);
      if (!shadowed) {
        items.push_back(row_json);
        if (std::find(contributing.begin(), contributing.end(), scope) == contributing.end()) contributing.push_back(scope);
      }
    }
  }
  double max_files = -1;
  bool has_max = false;
  if (config.is_object()) {
    const Json* mf = config.find("customCommandMaxFiles");
    if (mf != nullptr && mf->is_number()) { max_files = mf->as_number(); has_max = true; }
  }
  if (has_max && static_cast<double>(items.size()) > max_files) {
    const std::size_t keep_count = max_files <= 0 ? 0 : static_cast<std::size_t>(max_files);
    Json::Array kept_items;
    std::unordered_set<std::string> kept_commands;
    for (std::size_t i = 0; i < items.size() && i < keep_count; ++i) {
      kept_items.push_back(items[i]);
      const Json* cmd = items[i].find("command");
      if (cmd != nullptr && cmd->is_string()) kept_commands.insert(cmd->as_string());
    }
    Json::Array kept_all;
    for (const Json& row : all) {
      const Json* shadowed = row.find("shadowed");
      const bool is_shadowed = shadowed != nullptr && shadowed->is_bool() && shadowed->as_bool();
      const Json* cmd = row.find("command");
      const std::string command = cmd != nullptr && cmd->is_string() ? cmd->as_string() : "";
      if (is_shadowed || kept_commands.count(command) != 0) kept_all.push_back(row);
    }
    items = std::move(kept_items);
    all = std::move(kept_all);
  }
  if (!detailed) return Json::array(std::move(items));
  Json::Array providers;
  for (const std::string& name : contributing) providers.push_back(Json::string(name));
  Json::Object out;
  out.emplace_back("items", Json::array(std::move(items)));
  out.emplace_back("all", Json::array(std::move(all)));
  out.emplace_back("warnings", Json::array());
  out.emplace_back("providers", Json::array(std::move(providers)));
  return Json::object(std::move(out));
}
}  // namespace

[[nodiscard]] cppan::Result<cppan::Json> loadPromptCommandsDetailed(const cppan::Json& config, const cppan::Json& logger, std::string_view cwd) {
  try {
    return merge_prompt_commands(config, logger, std::string(cwd), true);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<cppan::Json> loadPromptCommands(const cppan::Json& config, const cppan::Json& logger, std::string_view cwd) {
  try {
    return merge_prompt_commands(config, logger, std::string(cwd), false);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

void hash_json_value(const cppan::Json& value, std::uint64_t& hash) {
  auto mix = [&](std::uint64_t part) { hash ^= part + 0x9e3779b97f4a7c15ULL + (hash << 6) + (hash >> 2); };
  mix(static_cast<std::uint64_t>(value.kind()));
  if (value.is_null()) return;
  if (value.is_bool()) { mix(value.as_bool() ? 1ULL : 0ULL); return; }
  if (value.is_number()) { const double number = value.as_number(); std::uint64_t bits = 0; std::memcpy(&bits, &number, sizeof(bits)); mix(bits); return; }
  if (value.is_string()) { mix(std::hash<std::string_view>{}(value.as_string())); return; }
  if (value.is_array()) { mix(value.as_array().size()); for (const cppan::Json& item : value.as_array()) hash_json_value(item, hash); return; }
  if (value.is_object()) { mix(value.as_object().size()); for (const auto& [key, item] : value.as_object()) { mix(std::hash<std::string_view>{}(key)); hash_json_value(item, hash); } }
}
void hash_text_value(std::string_view text, std::uint64_t& hash) {
  const std::uint64_t part = std::hash<std::string_view>{}(text);
  hash ^= part + 0x9e3779b97f4a7c15ULL + (hash << 6) + (hash >> 2);
}
[[nodiscard]] const cppan::Json* commandRootsFast(const cppan::Json& config, std::string_view cwd, std::string_view home) {
  static thread_local cppan::Json storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_json_value(config, hash); hash_text_value(cwd, hash); hash_text_value(home, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = commandRoots(config, cwd, home); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return &storage;
}
[[nodiscard]] const cppan::Json* loadPromptCommandsDetailedFast(const cppan::Json& config, const cppan::Json& logger, std::string_view cwd) {
  static thread_local cppan::Json storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_json_value(config, hash); hash_json_value(logger, hash); hash_text_value(cwd, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = loadPromptCommandsDetailed(config, logger, cwd); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return &storage;
}
[[nodiscard]] const cppan::Json* loadPromptCommandsFast(const cppan::Json& config, const cppan::Json& logger, std::string_view cwd) {
  static thread_local cppan::Json storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_json_value(config, hash); hash_json_value(logger, hash); hash_text_value(cwd, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = loadPromptCommands(config, logger, cwd); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return &storage;
}
[[nodiscard]] const cppan::Json* readCommandFileFast(std::string_view file, const cppan::Json& scope, const cppan::Json& logger, const cppan::Json& options) {
  static thread_local cppan::Json storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_text_value(file, hash); hash_json_value(scope, hash); hash_json_value(logger, hash); hash_json_value(options, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = readCommandFile(file, scope, logger, options); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return &storage;
}
[[nodiscard]] std::string_view expandCommandBodyFast(std::string_view body, std::string_view rawInput, const cppan::Json& limits) {
  static thread_local std::string storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_text_value(body, hash); hash_text_value(rawInput, hash); hash_json_value(limits, hash);
  if (cached && cached_hash == hash) return storage;
  auto built = expandCommandBody(body, rawInput, limits); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return storage;
}
}  // namespace custom_commands
