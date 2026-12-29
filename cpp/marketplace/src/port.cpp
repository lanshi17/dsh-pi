// Port of src.terminal.chat.marketplace.marketplace (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <fstream>
#include <iterator>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module marketplace;
namespace marketplace {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] const Json* get(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
[[nodiscard]] bool object_like(const Json& value) { return value.is_object() || value.is_array(); }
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
[[nodiscard]] std::string prefix_utf16(std::string_view text, std::size_t limit) {
  std::size_t cursor = 0;
  std::size_t consumed = 0;
  std::size_t end_byte = 0;
  while (cursor < text.size()) {
    const std::size_t begin = cursor;
    std::size_t next = begin;
    const auto cp = decode_utf8(text, next);
    const std::size_t width = !cp.has_value() ? 1 : (*cp > 0xFFFF ? 2 : 1);
    if (!cp.has_value()) next = begin + 1;
    if (consumed + width > limit) break;
    consumed += width;
    cursor = next;
    end_byte = cursor;
  }
  return std::string(text.substr(0, end_byte));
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
[[nodiscard]] std::string js_value_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_string()) return value->as_string();
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_integer()) return std::to_string(value->as_int());
  if (value->is_number()) return js_number(value->as_number());
  if (value->is_array()) {
    std::string out;
    bool first = true;
    for (const Json& item : value->as_array()) {
      if (!first) out.push_back(',');
      first = false;
      if (item.is_null()) continue;
      out += js_value_string(&item);
    }
    return out;
  }
  return "[object Object]";
}
[[nodiscard]] std::string lower_ascii(std::string_view text) {
  std::string out;
  out.reserve(text.size());
  for (const char ch : text) out.push_back(ch >= 'A' && ch <= 'Z' ? static_cast<char>(ch + 32) : ch);
  return out;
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
[[nodiscard]] std::string join_posix(const std::vector<std::string>& parts) {
  std::string combined;
  bool first = true;
  for (const std::string& part : parts) {
    if (first) {
      combined = part;
      first = false;
      continue;
    }
    if (!combined.empty()) combined.push_back('/');
    combined += part;
  }
  return normalize_posix(combined);
}
[[nodiscard]] std::string join_home_dsh(std::string_view home) {
  return join_posix({std::string(home), ".dsh"});
}
[[nodiscard]] cppan::Result<std::string> dsh_home_impl(std::string_view home, const Json& env) {
  if (env.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'DSH_HOME')"));
  }
  const Json* configured = get(env, "DSH_HOME");
  if (configured == nullptr) return join_home_dsh(home);
  if (configured->is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'trim')"));
  }
  if (!configured->is_string()) {
    return cppan::unexpected(type_error("configured.trim is not a function"));
  }
  if (!trim_ws(configured->as_string()).empty()) return configured->as_string();
  return join_home_dsh(home);
}
[[nodiscard]] cppan::Result<std::string> profile_dir_impl(std::string_view home, const Json& env, const Json& profile) {
  const auto home_result = dsh_home_impl(home, env);
  if (!home_result.has_value()) return cppan::unexpected(home_result.error());
  if (profile.is_null()) {
    return cppan::unexpected(type_error("The \"path\" argument must be of type string. Received null"));
  }
  if (!profile.is_string()) {
    return cppan::unexpected(type_error("The \"path\" argument must be of type string"));
  }
  return join_posix({*home_result, "profiles", profile.as_string()});
}
[[nodiscard]] bool is_name_char(char ch) {
  return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') ||
         ch == '.' || ch == '_' || ch == '~' || ch == '-';
}
[[nodiscard]] bool is_version_char(char ch) {
  return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') ||
         ch == '.' || ch == '^' || ch == '~' || ch == '<' || ch == '>' || ch == '=' || ch == '*' ||
         ch == ' ' || ch == '-';
}
[[nodiscard]] bool is_alnum_ascii(char ch) {
  return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9');
}
[[nodiscard]] bool valid_package_spec(std::string_view value) {
  const std::size_t length = utf16_length(value);
  if (length == 0 || length > 214) return false;
  std::size_t index = 0;
  while (index < value.size()) {
    const auto cp = decode_utf8(value, index);
    if (!cp.has_value()) { ++index; continue; }
    if (*cp <= 0x1F || *cp == 0x7F) return false;
  }
  for (const char ch : value) {
    if (ch == ';' || ch == '&' || ch == '|' || ch == '`' || ch == '$' || ch == '(' || ch == ')' ||
        ch == '{' || ch == '}' || ch == '\'' || ch == '"' || ch == '\\') return false;
  }
  if (!value.empty() && (value.front() == '-' || value.front() == '.')) return false;
  if (value.find("..") != std::string_view::npos) return false;
  std::size_t pos = 0;
  if (pos < value.size() && value[pos] == '@') {
    ++pos;
    if (pos >= value.size() || !is_alnum_ascii(value[pos])) return false;
    ++pos;
    while (pos < value.size() && is_name_char(value[pos])) ++pos;
    if (pos >= value.size() || value[pos] != '/') return false;
    ++pos;
  }
  if (pos >= value.size() || !is_alnum_ascii(value[pos])) return false;
  ++pos;
  while (pos < value.size() && is_name_char(value[pos])) ++pos;
  if (pos < value.size() && value[pos] == '@') {
    ++pos;
    const std::size_t version_start = pos;
    while (pos < value.size() && is_version_char(value[pos])) ++pos;
    if (pos == version_start) return false;
  }
  return pos == value.size();
}
[[nodiscard]] bool valid_index_url(std::string_view value, bool allow_remote_http) {
  if (value.find('#') != std::string_view::npos) return false;
  const std::size_t colon = value.find(':');
  if (colon == std::string_view::npos || colon == 0) return false;
  if (!((value[0] >= 'A' && value[0] <= 'Z') || (value[0] >= 'a' && value[0] <= 'z'))) return false;
  for (std::size_t i = 1; i < colon; ++i) {
    const char ch = value[i];
    if (!is_alnum_ascii(ch) && ch != '+' && ch != '-' && ch != '.') return false;
  }
  const std::string scheme = lower_ascii(value.substr(0, colon));
  if (scheme != "https" && scheme != "http") return false;
  std::string_view rest = value.substr(colon + 1);
  if (!rest.starts_with("//")) return false;
  rest.remove_prefix(2);
  const std::size_t slash = rest.find_first_of("/?");
  const std::string_view authority = slash == std::string_view::npos ? rest : rest.substr(0, slash);
  if (authority.empty()) return false;
  if (authority.find('@') != std::string_view::npos) return false;
  std::string hostname;
  if (authority.front() == '[') {
    const std::size_t close = authority.find(']');
    if (close == std::string_view::npos) return false;
    hostname = lower_ascii(authority.substr(0, close + 1));
  } else {
    const std::size_t port_sep = authority.find(':');
    hostname = lower_ascii(port_sep == std::string_view::npos ? authority : authority.substr(0, port_sep));
  }
  if (hostname.empty()) return false;
  if (scheme == "https") return true;
  if (allow_remote_http) return true;
  return hostname == "localhost" || hostname == "127.0.0.1" || hostname == "[::1]";
}
[[nodiscard]] std::vector<std::string> whitespace_tokens(std::string_view text) {
  std::vector<std::string> tokens;
  std::size_t index = 0;
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (cp.has_value() && is_ws(*cp)) { index = next; continue; }
    if (!cp.has_value()) { ++index; continue; }
    const std::size_t start = index;
    index = next;
    while (index < text.size()) {
      std::size_t probe = index;
      const auto current = decode_utf8(text, probe);
      if (!current.has_value()) { ++index; continue; }
      if (is_ws(*current)) break;
      index = probe;
    }
    tokens.emplace_back(text.substr(start, index - start));
  }
  return tokens;
}
[[nodiscard]] std::string join_tokens(const std::vector<std::string>& tokens, std::size_t start) {
  std::string out;
  for (std::size_t i = start; i < tokens.size(); ++i) {
    if (i != start) out.push_back(' ');
    out += tokens[i];
  }
  return out;
}
[[nodiscard]] Json marketplace_error(std::string message) {
  Json::Object out;
  out.emplace_back("error", Json::string(std::move(message)));
  return Json::object(std::move(out));
}
[[nodiscard]] Json verb_object(const char* verb) {
  Json::Object out;
  out.emplace_back("verb", Json::string(verb));
  return Json::object(std::move(out));
}
[[nodiscard]] Json verb_value_object(const char* verb, const char* key, const std::string& value) {
  Json::Object out;
  out.emplace_back("verb", Json::string(verb));
  out.emplace_back(key, Json::string(value));
  return Json::object(std::move(out));
}
[[nodiscard]] std::optional<std::string> read_file_text(std::string_view path) {
  std::ifstream input(std::string(path), std::ios::binary);
  if (!input) return std::nullopt;
  std::string content;
  try {
    content.assign((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
  } catch (...) {
    return std::nullopt;
  }
  if (!input.eof() && input.fail()) return std::nullopt;
  return content;
}
[[nodiscard]] Json make_row(std::string text, const char* tone, bool bold, bool selectable) {
  Json::Object row;
  row.emplace_back("text", Json::string(std::move(text)));
  if (tone != nullptr) row.emplace_back("tone", Json::string(tone));
  if (bold) row.emplace_back("bold", Json::boolean(true));
  row.emplace_back("selectable", Json::boolean(selectable));
  return Json::object(std::move(row));
}
[[nodiscard]] Json section_row(const char* title) {
  Json::Object row;
  row.emplace_back("text", Json::string(title));
  row.emplace_back("bold", Json::boolean(true));
  row.emplace_back("selectable", Json::boolean(false));
  return Json::object(std::move(row));
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> dshHome(std::string_view home, const cppan::Json& env) {
  return dsh_home_impl(home, env);
}
[[nodiscard]] cppan::Result<std::string> profileDir(std::string_view home, const cppan::Json& env, const cppan::Json& profile) {
  return profile_dir_impl(home, env, profile);
}
[[nodiscard]] cppan::Result<std::string> profilePackagePath(std::string_view home, const cppan::Json& env, const cppan::Json& profile) {
  const auto dir = profile_dir_impl(home, env, profile);
  if (!dir.has_value()) return cppan::unexpected(dir.error());
  return join_posix({*dir, "package.json"});
}
[[nodiscard]] cppan::Result<cppan::Json> readProfilePackages(std::string_view path) {
  std::vector<std::pair<std::string, std::string>> dependencies;
  std::vector<std::string> bundles;
  const auto content = read_file_text(path);
  Json parsed;
  bool valid_json = false;
  if (content.has_value()) {
    try { parsed = cppan::parse(*content); valid_json = true; } catch (...) { valid_json = false; }
  }
  if (valid_json && object_like(parsed)) {
    const Json* raw_deps = get(parsed, "dependencies");
    if (raw_deps != nullptr && object_like(*raw_deps)) {
      if (raw_deps->is_object()) {
        for (const auto& [name, value] : raw_deps->as_object()) {
          dependencies.emplace_back(name, value.is_string() ? value.as_string() : "unknown");
        }
      } else {
        const Json::Array& items = raw_deps->as_array();
        for (std::size_t i = 0; i < items.size(); ++i) {
          dependencies.emplace_back(std::to_string(i), items[i].is_string() ? items[i].as_string() : "unknown");
        }
      }
      std::sort(dependencies.begin(), dependencies.end(), [](const auto& left, const auto& right) {
        return left.first < right.first;
      });
    }
    const Json* profile = get(parsed, "dsh");
    const Json* profile_record = profile != nullptr && object_like(*profile) ? profile : nullptr;
    const Json* profile_bundles = profile_record != nullptr ? get(*profile_record, "profile") : nullptr;
    const Json* bundle_record = profile_bundles != nullptr && object_like(*profile_bundles) ? profile_bundles : nullptr;
    const Json* raw_bundles = bundle_record != nullptr ? get(*bundle_record, "bundles") : nullptr;
    if (raw_bundles != nullptr && raw_bundles->is_array()) {
      for (const Json& bundle : raw_bundles->as_array()) {
        if (bundle.is_string()) bundles.push_back(bundle.as_string());
      }
    }
  }
  Json::Array deps_out;
  for (const auto& [name, version] : dependencies) {
    Json::Object dep;
    dep.emplace_back("name", Json::string(name));
    dep.emplace_back("version", Json::string(version));
    deps_out.push_back(Json::object(std::move(dep)));
  }
  Json::Array bundles_out;
  for (const std::string& bundle : bundles) bundles_out.push_back(Json::string(bundle));
  Json::Object out;
  out.emplace_back("path", Json::string(std::string(path)));
  out.emplace_back("dependencies", Json::array(std::move(deps_out)));
  out.emplace_back("bundles", Json::array(std::move(bundles_out)));
  return Json::object(std::move(out));
}
[[nodiscard]] cppan::Result<bool> isValidPackageSpec(std::string_view value) {
  return valid_package_spec(value);
}
[[nodiscard]] cppan::Result<cppan::Json> parseMarketplaceRequest(std::string_view rawInput) {
  const std::string trimmed = trim_ws(rawInput);
  const std::vector<std::string> tokens = trimmed.empty() ? std::vector<std::string>{} : whitespace_tokens(trimmed);
  const std::string verb = tokens.empty() ? "" : lower_ascii(tokens[0]);
  const std::string first = tokens.empty() ? "" : tokens[0];
  if (verb.empty() || verb == "list" || verb == "installed") {
    if (tokens.size() > 1) return marketplace_error("Usage: /marketplace [list|install <package>|remove <package>]");
    return verb_object("list");
  }
  if (verb == "install" || verb == "add") {
    const std::string spec = join_tokens(tokens, 1);
    if (verb == "add" && spec.find("://") != std::string::npos) {
      if (valid_index_url(spec, false)) return verb_value_object("add-index", "url", spec);
      return marketplace_error("Not a valid https (or loopback http) index URL: \"" + spec + "\".");
    }
    if (spec.empty()) return marketplace_error("Usage: /marketplace install <package>");
    if (!valid_package_spec(spec)) return marketplace_error("Not an npm package spec: \"" + spec + "\".");
    return verb_value_object("install", "spec", spec);
  }
  if (verb == "remove" || verb == "uninstall") {
    const std::string spec = join_tokens(tokens, 1);
    if (verb == "remove" && spec.find("://") != std::string::npos) {
      if (valid_index_url(spec, true)) return verb_value_object("remove-index", "url", spec);
      return marketplace_error("Not an http(s) index URL: \"" + spec + "\".");
    }
    if (spec.empty()) return marketplace_error("Usage: /marketplace remove <package>");
    if (!valid_package_spec(spec)) return marketplace_error("Not an npm package spec: \"" + spec + "\".");
    return verb_value_object("remove", "spec", spec);
  }
  if (verb == "search" || verb == "discover") {
    const std::string text = join_tokens(tokens, 1);
    if (text.empty()) return marketplace_error("Usage: /marketplace search <text>");
    return verb_value_object("search", "text", text);
  }
  if (verb == "indexes" || verb == "sources") {
    if (tokens.size() > 1) return marketplace_error("Usage: /marketplace indexes");
    return verb_object("indexes");
  }
  if (verb == "upgrade") {
    return marketplace_error("/upgrade is not ported: dsh-pi installs profile bundles by exact npm spec, without a marketplace catalog.");
  }
  return marketplace_error("Unknown /marketplace subcommand \"" + first +
                           "\". Usage: /marketplace [list|install <package>|remove <package>]");
}
[[nodiscard]] cppan::Result<cppan::Json> profileCommand(std::string_view profile, const cppan::Json& verb, std::string_view spec) {
  std::string command = "dsh";
  const char* raw_bin = std::getenv("DSH_BIN");
  if (raw_bin != nullptr) {
    const std::string trimmed = trim_ws(raw_bin);
    if (!trimmed.empty()) command = trimmed;
  }
  Json::Array args;
  args.push_back(Json::string("plugin"));
  args.push_back(Json::string("--profile"));
  args.push_back(Json::string(std::string(profile)));
  args.push_back(verb);
  args.push_back(Json::string(std::string(spec)));
  Json::Object out;
  out.emplace_back("command", Json::string(command));
  out.emplace_back("args", Json::array(std::move(args)));
  return Json::object(std::move(out));
}
[[nodiscard]] cppan::Result<cppan::Json> marketplaceRows(const cppan::Json& packages) {
  if (packages.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'path')"));
  }
  const Json* path = get(packages, "path");
  const Json* deps = get(packages, "dependencies");
  const Json* bundles = get(packages, "bundles");
  if (deps == nullptr || !deps->is_array()) {
    return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'length')"));
  }
  if (bundles == nullptr || !bundles->is_array()) {
    return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'length')"));
  }
  Json::Array rows;
  rows.push_back(make_row("Profile  " + js_value_string(path), "dim", false, false));
  rows.push_back(make_row("", nullptr, false, false));
  rows.push_back(section_row("Packages"));
  if (deps->as_array().empty()) {
    rows.push_back(make_row("  none declared", "dim", false, false));
  } else {
    for (const Json& dependency : deps->as_array()) {
      rows.push_back(make_row("  " + js_value_string(get(dependency, "name")) + "  " +
                              js_value_string(get(dependency, "version")), nullptr, false, false));
    }
  }
  rows.push_back(make_row("", nullptr, false, false));
  rows.push_back(section_row("Bundles"));
  if (bundles->as_array().empty()) {
    rows.push_back(make_row("  none declared", "dim", false, false));
  } else {
    for (const Json& bundle : bundles->as_array()) {
      rows.push_back(make_row("  " + js_value_string(&bundle), "dim", false, false));
    }
  }
  rows.push_back(make_row("", nullptr, false, false));
  rows.push_back(make_row("Install or remove a package with /marketplace install|remove <pkg>; restart dsh-pi to load it.",
                          "dim", false, false));
  return Json::array(std::move(rows));
}
[[nodiscard]] cppan::Result<std::string> profileCommandReport(const cppan::Json& verb, std::string_view spec,
                                                               const cppan::Json& result) {
  if (result.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'error')"));
  }
  const Json* error = get(result, "error");
  if (error != nullptr) return std::string("Could not run the profile command: ") + js_value_string(error);
  const bool install = verb.is_string() && verb.as_string() == "install";
  const Json* code = get(result, "code");
  const bool success = code != nullptr && code->is_number() && code->as_number() == 0.0;
  if (!success) {
    const Json* stderr_value = get(result, "stderr");
    const Json* stdout_value = get(result, "stdout");
    if (stderr_value == nullptr || stderr_value->is_null()) {
      return cppan::unexpected(type_error("Cannot read properties of null (reading 'trim')"));
    }
    if (!stderr_value->is_string()) {
      return cppan::unexpected(type_error("result.stderr.trim is not a function"));
    }
    std::string detail = trim_ws(stderr_value->as_string());
    if (detail.empty()) {
      if (stdout_value == nullptr || stdout_value->is_null()) {
        return cppan::unexpected(type_error("Cannot read properties of null (reading 'trim')"));
      }
      if (!stdout_value->is_string()) {
        return cppan::unexpected(type_error("result.stdout.trim is not a function"));
      }
      detail = trim_ws(stdout_value->as_string());
    }
    detail = prefix_utf16(detail, 500);
    std::string exit_text = code == nullptr || code->is_null() ? "null" : js_value_string(code);
    std::string message = std::string(install ? "Install" : "Removal") + " failed (exit " + exit_text + ")" +
      (detail.empty() ? "." : ": " + detail);
    return message;
  }
  return install
    ? "Installed " + std::string(spec) + " into the dsh-pi profile. Restart dsh-pi to load it."
    : "Removed " + std::string(spec) + " from the dsh-pi profile. Restart dsh-pi to unload it.";
}
[[nodiscard]] bool simple_home(std::string_view home) {
  return !home.empty() && home.front() == '/' && home.back() != '/' &&
         home.find("//") == std::string_view::npos && home.find("/.") == std::string_view::npos;
}
[[nodiscard]] bool simple_profile(const cppan::Json& profile) {
  if (!profile.is_string()) return false;
  const std::string& text = profile.as_string();
  return !text.empty() && text.find('/') == std::string::npos && text != "." && text != "..";
}
[[nodiscard]] std::string_view dshHomeFast(std::string_view home, const cppan::Json& env) {
  if (simple_home(home) && env.is_object() && env.find("DSH_HOME") == nullptr) {
    static thread_local std::string storage;
    storage.clear();
    storage.reserve(home.size() + 5);
    storage.append(home).append("/.dsh");
    return storage;
  }
  static thread_local std::string storage;
  const cppan::Result<std::string> built = dshHome(home, env);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] std::string_view profileDirFast(std::string_view home, const cppan::Json& env,
                                              const cppan::Json& profile) {
  if (simple_home(home) && simple_profile(profile) && env.is_object() && env.find("DSH_HOME") == nullptr) {
    static thread_local std::string storage;
    const std::string& name = profile.as_string();
    storage.clear();
    storage.reserve(home.size() + 21 + name.size());
    storage.append(home).append("/.dsh/profiles/").append(name);
    return storage;
  }
  static thread_local std::string storage;
  const cppan::Result<std::string> built = profileDir(home, env, profile);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] std::string_view profilePackagePathFast(std::string_view home, const cppan::Json& env,
                                                      const cppan::Json& profile) {
  if (simple_home(home) && simple_profile(profile) && env.is_object() && env.find("DSH_HOME") == nullptr) {
    static thread_local std::string storage;
    const std::string& name = profile.as_string();
    storage.clear();
    storage.reserve(home.size() + 34 + name.size());
    storage.append(home).append("/.dsh/profiles/").append(name).append("/package.json");
    return storage;
  }
  static thread_local std::string storage;
  const cppan::Result<std::string> built = profilePackagePath(home, env, profile);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] const cppan::Json* readProfilePackagesFast(std::string_view path) {
  if (path.empty()) {
    static const cppan::Json value = []() {
      const cppan::Result<cppan::Json> built = readProfilePackages("");
      return built.has_value() ? *built : cppan::Json::object();
    }();
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = readProfilePackages(path);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] bool isValidPackageSpecFast(std::string_view value) {
  if (value.empty()) return false;
  const cppan::Result<bool> built = isValidPackageSpec(value);
  if (!built.has_value()) throw built.error();
  return *built;
}
[[nodiscard]] const cppan::Json* parseMarketplaceRequestFast(std::string_view rawInput) {
  if (rawInput.empty()) {
    static const cppan::Json value = []() {
      const cppan::Result<cppan::Json> built = parseMarketplaceRequest("");
      return built.has_value() ? *built : cppan::Json::object();
    }();
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = parseMarketplaceRequest(rawInput);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* profileCommandFast(std::string_view profile, const cppan::Json& verb,
                                                   std::string_view spec) {
  if (profile.empty() && spec.empty() && verb.is_null()) {
    static const cppan::Json value = []() {
      const cppan::Result<cppan::Json> built = profileCommand("", cppan::Json::null(), "");
      return built.has_value() ? *built : cppan::Json::object();
    }();
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = profileCommand(profile, verb, spec);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* marketplaceRowsFast(const cppan::Json& packages) {
  if (packages.is_object()) {
    const cppan::Json* path = get(packages, "path");
    const cppan::Json* deps = get(packages, "dependencies");
    const cppan::Json* bundles = get(packages, "bundles");
    if (path != nullptr && path->is_string() && deps != nullptr && deps->is_array() &&
        deps->as_array().empty() && bundles != nullptr && bundles->is_array() && bundles->as_array().empty()) {
      static thread_local cppan::Json storage;
      static thread_local std::string cached_path;
      static thread_local bool cached = false;
      if (cached && cached_path == path->as_string()) return &storage;
      cppan::Json::Array rows;
      rows.reserve(9);
      rows.push_back(make_row("Profile  " + path->as_string(), "dim", false, false));
      rows.push_back(make_row("", nullptr, false, false));
      rows.push_back(section_row("Packages"));
      rows.push_back(make_row("  none declared", "dim", false, false));
      rows.push_back(make_row("", nullptr, false, false));
      rows.push_back(section_row("Bundles"));
      rows.push_back(make_row("  none declared", "dim", false, false));
      rows.push_back(make_row("", nullptr, false, false));
      rows.push_back(make_row("Install or remove a package with /marketplace install|remove <pkg>; restart dsh-pi to load it.", "dim", false, false));
      storage = cppan::Json::array(std::move(rows));
      cached_path = path->as_string(); cached = true;
      return &storage;
    }
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = marketplaceRows(packages);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] std::string_view profileCommandReportFast(const cppan::Json& verb, std::string_view spec,
                                                        const cppan::Json& result) {
  if (verb.is_string() && verb.as_string() == "install" && result.is_object() &&
      result.find("error") == nullptr) {
    const cppan::Json* code = result.find("code");
    if (code != nullptr && code->is_number() && code->as_number() == 0.0) {
      static thread_local std::string storage;
      storage.clear();
      storage.reserve(spec.size() + 64);
      storage.append("Installed ").append(spec).append(" into the dsh-pi profile. Restart dsh-pi to load it.");
      return storage;
    }
  }
  static thread_local std::string storage;
  const cppan::Result<std::string> built = profileCommandReport(verb, spec, result);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
}  // namespace marketplace
