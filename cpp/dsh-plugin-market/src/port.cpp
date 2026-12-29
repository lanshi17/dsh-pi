// Port of src.terminal.chat.marketplace.dsh-plugin-market (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module dsh_plugin_market;
namespace dsh_plugin_market {
namespace {
using cppan::Json;
constexpr const char* CATALOG_EN = "https://api.dsh-plugin.org/plugins.en.json";
constexpr const char* CATALOG_ZH = "https://api.dsh-plugin.org/plugins.zh.json";
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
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
[[nodiscard]] std::string lower_utf8(std::string_view text) {
  std::string out;
  std::size_t index = 0;
  while (index < text.size()) {
    const std::size_t begin = index;
    const auto cp = decode_utf8(text, index);
    if (!cp.has_value()) { out.push_back(text[begin]); ++index; continue; }
    if (*cp >= 'A' && *cp <= 'Z') out.push_back(static_cast<char>(*cp + 32));
    else out.append(text, begin, index - begin);
  }
  return out;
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
[[nodiscard]] bool truthy(const Json* value) {
  if (value == nullptr || value->is_null()) return false;
  if (value->is_bool()) return value->as_bool();
  if (value->is_number()) return value->as_number() != 0.0 && !std::isnan(value->as_number());
  if (value->is_string()) return !value->as_string().empty();
  return true;
}
[[nodiscard]] std::string text_of(const Json* value) {
  return value != nullptr && value->is_string() ? trim_ws(value->as_string()) : "";
}
[[nodiscard]] Json string_array_of(const Json* value) {
  Json::Array out;
  if (value != nullptr && value->is_array()) {
    for (const Json& item : value->as_array()) {
      if (!item.is_string()) continue;
      const std::string trimmed = trim_ws(item.as_string());
      if (!trimmed.empty()) out.push_back(Json::string(trimmed));
    }
  }
  return Json::array(std::move(out));
}
[[nodiscard]] double number_value(const Json* value) {
  if (value == nullptr || !value->is_number()) return 0.0;
  const double number = value->as_number();
  return std::isfinite(number) && number > 0.0 ? number : 0.0;
}
[[nodiscard]] bool ascii_alnum(char ch) {
  return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9');
}
[[nodiscard]] bool valid_repo(std::string_view value) {
  if (value.find("..") != std::string_view::npos) return false;
  std::size_t slash = std::string_view::npos;
  std::size_t count = 0;
  for (std::size_t i = 0; i < value.size(); ++i) if (value[i] == '/') { slash = i; ++count; }
  if (count != 1 || slash == 0 || slash + 1 >= value.size()) return false;
  const auto segment_ok = [&](std::string_view segment) {
    if (segment.empty() || !ascii_alnum(segment[0])) return false;
    for (std::size_t i = 1; i < segment.size(); ++i) {
      const char ch = segment[i];
      if (!ascii_alnum(ch) && ch != '_' && ch != '.' && ch != '-') return false;
    }
    return true;
  };
  return segment_ok(value.substr(0, slash)) && segment_ok(value.substr(slash + 1));
}
[[nodiscard]] bool is_name_char(char ch) {
  return ascii_alnum(ch) || ch == '.' || ch == '_' || ch == '~' || ch == '-';
}
[[nodiscard]] bool is_version_char(char ch) {
  return ascii_alnum(ch) || ch == '.' || ch == '^' || ch == '~' || ch == '<' || ch == '>' || ch == '=' || ch == '*' || ch == ' ' || ch == '-';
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
    if (pos >= value.size() || !ascii_alnum(value[pos])) return false;
    ++pos;
    while (pos < value.size() && is_name_char(value[pos])) ++pos;
    if (pos >= value.size() || value[pos] != '/') return false;
    ++pos;
  }
  if (pos >= value.size() || !ascii_alnum(value[pos])) return false;
  ++pos;
  while (pos < value.size() && is_name_char(value[pos])) ++pos;
  if (pos < value.size() && value[pos] == '@') {
    ++pos;
    const std::size_t start = pos;
    while (pos < value.size() && is_version_char(value[pos])) ++pos;
    if (pos == start) return false;
  }
  return pos == value.size();
}
[[nodiscard]] std::optional<Json> normalize_entry(const Json& item) {
  if (!item.is_object()) return std::nullopt;
  std::string name = text_of(get(item, "s"));
  if (name.empty()) name = text_of(get(item, "n"));
  if (name.empty() || utf16_length(name) > 214) return std::nullopt;
  std::size_t cursor = 0;
  while (cursor < name.size()) {
    std::size_t next = cursor;
    const auto cp = decode_utf8(name, next);
    if (!cp.has_value()) { ++cursor; continue; }
    if (*cp <= 0x1F || *cp == 0x7F) return std::nullopt;
    cursor = next;
  }
  const Json* repo_info = get(item, "r");
  const Json* repo_record = repo_info != nullptr && repo_info->is_object() ? repo_info : nullptr;
  const std::string repo = repo_record != nullptr ? text_of(get(*repo_record, "repo")) : "";
  const std::string npm = repo_record != nullptr ? text_of(get(*repo_record, "npmPackage")) : "";
  std::string install_spec;
  if (!npm.empty() && valid_package_spec(npm)) install_spec = npm;
  else if (!repo.empty() && valid_repo(repo)) install_spec = "github:" + repo;
  const Json* version_raw = get(item, "v");
  const Json* topics = get(item, "t");
  const Json* features = get(item, "f");
  Json::Object entry;
  entry.emplace_back("name", Json::string(name));
  entry.emplace_back("owner", Json::string(text_of(get(item, "o"))));
  entry.emplace_back("version", Json::string(text_of(get(item, "vr"))));
  entry.emplace_back("category", Json::string(text_of(get(item, "c"))));
  entry.emplace_back("topics", string_array_of(topics));
  entry.emplace_back("features", string_array_of(features));
  entry.emplace_back("description", Json::string(text_of(get(item, "d"))));
  entry.emplace_back("repo", Json::string(repo));
  entry.emplace_back("npmPackage", Json::string(npm));
  entry.emplace_back("installSpec", Json::string(install_spec));
  entry.emplace_back("stars", Json::real(number_value(get(item, "sg"))));
  entry.emplace_back("forks", Json::real(number_value(get(item, "fk"))));
  entry.emplace_back("verified", Json::boolean(text_of(version_raw) == "verified"));
  entry.emplace_back("updatedAt", Json::string(text_of(get(item, "u"))));
  entry.emplace_back("addedAt", Json::string(text_of(get(item, "a"))));
  return Json::object(std::move(entry));
}
[[nodiscard]] std::string display_inline_text(std::string_view text) {
  std::string out;
  std::size_t cursor = 0;
  static constexpr char hex[] = "0123456789abcdef";
  while (cursor < text.size()) {
    const std::size_t begin = cursor;
    const auto cp = decode_utf8(text, cursor);
    if (!cp.has_value()) { out.push_back(text[begin]); ++cursor; continue; }
    if (*cp == 0x0A) { out += "\\x0a"; continue; }
    if (*cp <= 0x09 || (*cp >= 0x0B && *cp <= 0x1F) || (*cp >= 0x7F && *cp <= 0x9F)) {
      out += "\\x";
      out.push_back(hex[(*cp >> 4) & 0xF]);
      out.push_back(hex[*cp & 0xF]);
      continue;
    }
    out.append(text, begin, cursor - begin);
  }
  return out;
}
[[nodiscard]] double to_number(const Json* value) {
  if (value == nullptr) return std::numeric_limits<double>::quiet_NaN();
  if (value->is_null()) return 0.0;
  if (value->is_bool()) return value->as_bool() ? 1.0 : 0.0;
  if (value->is_number()) return value->as_number();
  if (value->is_string()) {
    const std::string trimmed = trim_ws(value->as_string());
    if (trimmed.empty()) return 0.0;
    char* end = nullptr;
    const double parsed = std::strtod(trimmed.c_str(), &end);
    if (end == trimmed.c_str() || *end != '\0') return std::numeric_limits<double>::quiet_NaN();
    return parsed;
  }
  return std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] Json make_row(std::string text, const char* tone, bool bold, bool selectable) {
  Json::Object row;
  row.emplace_back("text", Json::string(std::move(text)));
  if (tone != nullptr) row.emplace_back("tone", Json::string(tone));
  if (bold) row.emplace_back("bold", Json::boolean(true));
  row.emplace_back("selectable", Json::boolean(selectable));
  return Json::object(std::move(row));
}
[[nodiscard]] std::string join_parts(const std::vector<std::string>& parts) {
  std::string out;
  for (std::size_t i = 0; i < parts.size(); ++i) {
    if (i != 0) out += " · ";
    out += parts[i];
  }
  return out;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> parseDshPluginCatalog(const cppan::Json& payload) {
  if (!payload.is_array()) return Json::array();
  Json::Array entries;
  for (const Json& item : payload.as_array()) {
    const auto entry = normalize_entry(item);
    if (entry.has_value()) entries.push_back(*entry);
  }
  return Json::array(std::move(entries));
}
[[nodiscard]] cppan::Result<cppan::Json> searchDshPluginEntries(const cppan::Json& entries, std::string_view query,
                                                                 const cppan::Json& limit) {
  const std::vector<std::string> terms = [&]() {
    std::vector<std::string> out;
    const std::string lowered = lower_utf8(query);
    std::size_t cursor = 0;
    while (cursor < lowered.size()) {
      std::size_t next = cursor;
      const auto cp = decode_utf8(lowered, next);
      if (cp.has_value() && is_ws(*cp)) { cursor = next; continue; }
      if (!cp.has_value()) { ++cursor; continue; }
      const std::size_t start = cursor;
      cursor = next;
      while (cursor < lowered.size()) {
        std::size_t probe = cursor;
        const auto current = decode_utf8(lowered, probe);
        if (!current.has_value()) { ++cursor; continue; }
        if (is_ws(*current)) break;
        cursor = probe;
      }
      out.emplace_back(lowered.substr(start, cursor - start));
    }
    return out;
  }();
  std::vector<const Json*> matched;
  if (terms.empty()) {
    if (entries.is_null() || !entries.is_array()) {
      return cppan::unexpected(cppan::PortError{"TypeError", "matched is not iterable"});
    }
    for (const Json& entry : entries.as_array()) matched.push_back(&entry);
  } else {
    if (entries.is_null()) return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'filter')"});
    if (!entries.is_array()) return cppan::unexpected(cppan::PortError{"TypeError", "entries.filter is not a function"});
    for (const Json& entry : entries.as_array()) {
      const Json* name = get(entry, "name");
      const Json* owner = get(entry, "owner");
      const Json* description = get(entry, "description");
      const Json* category = get(entry, "category");
      const Json* features = get(entry, "features");
      const Json* topics = get(entry, "topics");
      std::vector<std::string> fields;
      const auto add = [&](const Json* value) {
        if (value == nullptr || value->is_null()) return;
        fields.push_back(js_value_string(value));
      };
      add(name); add(owner); add(description); add(category);
      if (features == nullptr || !features->is_array()) return cppan::unexpected(cppan::PortError{"TypeError", "entry.features is not iterable"});
      for (const Json& item : features->as_array()) { if (item.is_null()) continue; fields.push_back(js_value_string(&item)); }
      if (topics == nullptr || !topics->is_array()) return cppan::unexpected(cppan::PortError{"TypeError", "entry.topics is not iterable"});
      for (const Json& item : topics->as_array()) { if (item.is_null()) continue; fields.push_back(js_value_string(&item)); }
      std::string haystack;
      for (std::size_t i = 0; i < fields.size(); ++i) {
        if (i != 0) haystack.push_back(' ');
        haystack += fields[i];
      }
      haystack = lower_utf8(haystack);
      bool all = true;
      for (const std::string& term : terms) if (haystack.find(term) == std::string::npos) { all = false; break; }
      if (all) matched.push_back(&entry);
    }
  }
  std::stable_sort(matched.begin(), matched.end(), [](const Json* left, const Json* right) {
    const double ls = get(*left, "stars") != nullptr && get(*left, "stars")->is_number() ? get(*left, "stars")->as_number() : 0.0;
    const double rs = get(*right, "stars") != nullptr && get(*right, "stars")->is_number() ? get(*right, "stars")->as_number() : 0.0;
    if (ls != rs) return ls > rs;
    const std::string lname = js_value_string(get(*left, "name"));
    const std::string rname = js_value_string(get(*right, "name"));
    return lname < rname;
  });
  const double max_limit = std::max(0.0, to_number(&limit));
  std::size_t cap = 0;
  if (std::isnan(max_limit)) cap = 0;
  else if (std::isinf(max_limit)) cap = matched.size();
  else {
    const double truncated = std::trunc(max_limit);
    cap = truncated <= 0.0 ? 0 : truncated >= static_cast<double>(matched.size()) ? matched.size() : static_cast<std::size_t>(truncated);
  }
  Json::Array out;
  for (std::size_t i = 0; i < matched.size() && i < cap; ++i) out.push_back(js_numbers(*matched[i]));
  return Json::array(std::move(out));
}
[[nodiscard]] cppan::Result<std::string> dshPluginCatalogUrl(std::string_view locale) {
  const char* raw = std::getenv("DSH_PI_DSH_PLUGIN_CATALOG_URL");
  if (raw != nullptr) {
    const std::string trimmed = trim_ws(raw);
    if (!trimmed.empty()) return trimmed;
  }
  return locale == "zh" ? std::string(CATALOG_ZH) : std::string(CATALOG_EN);
}
[[nodiscard]] cppan::Result<cppan::Json> clearDshPluginCatalogCache() { return opaque_undefined(); }
[[nodiscard]] cppan::Result<cppan::Json> dshPluginSearchView(const cppan::Json& results, std::string_view query, bool zh) {
  if (results.is_null() || !results.is_array()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "results is not iterable"});
  }
  const auto t = [&](const char* en, const char* cn) { return std::string(zh ? cn : en); };
  Json::Array rows;
  Json::Array entries;
  const auto push = [&](Json row, const Json* entry = nullptr) {
    rows.push_back(std::move(row));
    entries.push_back(entry == nullptr ? opaque_undefined() : js_numbers(*entry));
  };
  const std::string trimmed_query = trim_ws(query);
  const std::string scope = trimmed_query.empty()
    ? t("popular by stars", "按星标排序的热门插件")
    : "\"" + display_inline_text(trimmed_query) + "\"";
  Json::Object header;
  header.emplace_back("text", Json::string(t("dsh-plugin Hub", "dsh-plugin 插件市场") + " · " + scope + " · " +
                                            std::to_string(results.as_array().size())));
  header.emplace_back("bold", Json::boolean(true));
  header.emplace_back("selectable", Json::boolean(false));
  push(Json::object(std::move(header)));
  if (results.as_array().empty()) {
    push(make_row(t("  No plugins match this search.", "  没有匹配的插件。"), "dim", false, false));
    Json::Object out;
    out.emplace_back("rows", Json::array(std::move(rows)));
    out.emplace_back("entries", Json::array(std::move(entries)));
    return Json::object(std::move(out));
  }
  for (const Json& entry : results.as_array()) {
    const Json* install_spec_ptr = get(entry, "installSpec");
    const bool installable = !(install_spec_ptr != nullptr && install_spec_ptr->is_string() && install_spec_ptr->as_string().empty());
    std::vector<std::string> parts;
    parts.push_back(std::string(installable ? "● " : "○ ") + display_inline_text(js_value_string(get(entry, "name"))));
    const Json* version = get(entry, "version");
    if (!(version != nullptr && version->is_string() && version->as_string().empty())) {
      parts.push_back(display_inline_text(js_value_string(version)));
    }
    const Json* owner = get(entry, "owner");
    if (!(owner != nullptr && owner->is_string() && owner->as_string().empty())) {
      parts.push_back("@" + display_inline_text(js_value_string(owner)));
    }
    parts.push_back("★" + js_value_string(get(entry, "stars")));
    if (truthy(get(entry, "verified"))) parts.push_back(t("verified", "已验证"));
    const Json* category = get(entry, "category");
    if (!(category != nullptr && category->is_string() && category->as_string().empty())) {
      parts.push_back(display_inline_text(js_value_string(category)));
    }
    const std::string first_text = join_parts(parts);
    if (installable) push(make_row(first_text, nullptr, false, true), &entry);
    else push(make_row(first_text, "dim", false, false));
    std::string description = display_inline_text(js_value_string(get(entry, "description")));
    if (utf16_length(description) > 180) description = prefix_utf16(description, 177) + "…";
    const std::string second_text = "    " + description +
      (installable ? "  ·  " + t("install", "安装") + " " + display_inline_text(js_value_string(install_spec_ptr))
                   : "  ·  " + t("no install source", "无安装源"));
    push(make_row(second_text, "dim", false, false));
  }
  push(make_row(
    t("Enter installs the selected plugin through dsh plugin --profile dsh-pi add <spec>; restart to load it.",
      "Enter 通过 dsh plugin --profile dsh-pi add <spec> 安装所选插件；重启后加载。"),
    "dim", false, false));
  Json::Object out;
  out.emplace_back("rows", Json::array(std::move(rows)));
  out.emplace_back("entries", Json::array(std::move(entries)));
  return Json::object(std::move(out));
}
[[nodiscard]] const cppan::Json& empty_array() {
  static const cppan::Json value = cppan::Json::array();
  return value;
}
[[nodiscard]] const cppan::Json* parseDshPluginCatalogFast(const cppan::Json& payload) {
  if (!payload.is_array() || payload.as_array().empty()) return &empty_array();
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> result = parseDshPluginCatalog(payload);
  if (!result.has_value()) throw result.error();
  storage = *result;
  return &storage;
}
[[nodiscard]] const cppan::Json* searchDshPluginEntriesFast(const cppan::Json& entries,
                                                            std::string_view query,
                                                            const cppan::Json& limit) {
  if (entries.is_array() && entries.as_array().empty()) return &empty_array();
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> result = searchDshPluginEntries(entries, query, limit);
  if (!result.has_value()) throw result.error();
  storage = *result;
  return &storage;
}
[[nodiscard]] std::string_view dshPluginCatalogUrlFast(std::string_view locale) {
  const char* raw = std::getenv("DSH_PI_DSH_PLUGIN_CATALOG_URL");
  if (raw != nullptr) {
    const std::string trimmed = trim_ws(raw);
    if (!trimmed.empty()) {
      static thread_local std::string storage;
      storage = trimmed;
      return storage;
    }
  }
  return locale == "zh" ? std::string_view(CATALOG_ZH) : std::string_view(CATALOG_EN);
}
void clearDshPluginCatalogCacheFast() {}
}  // namespace dsh_plugin_market
