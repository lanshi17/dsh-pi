// Port of src.terminal.chat.marketplace.skill-search (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module skill_search;
namespace skill_search {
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
  index += length; return cp;
}
[[nodiscard]] std::string trim_ws(std::string_view text) {
  std::size_t start = 0;
  while (start < text.size()) {
    std::size_t next = start;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_ws(*cp)) break;
    start = next;
  }
  std::size_t cursor = start, end = start;
  while (cursor < text.size()) {
    std::size_t next = cursor;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { end = text.size(); break; }
    if (!is_ws(*cp)) end = next;
    cursor = next;
  }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] char ascii_lower(char value) {
  return value >= 'A' && value <= 'Z' ? static_cast<char>(value - 'A' + 'a') : value;
}
[[nodiscard]] std::string lower_ascii(std::string_view text) {
  std::string out;
  out.reserve(text.size());
  for (const char ch : text) out.push_back(ascii_lower(ch));
  return out;
}
[[nodiscard]] std::optional<std::size_t> separator_index(std::string_view text) {
  std::size_t index = 0;
  while (index < text.size()) {
    if (text[index] == '[') return index;
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { ++index; continue; }
    if (is_ws(*cp)) return index;
    index = next;
  }
  return std::nullopt;
}
[[nodiscard]] const Json* field(const Json* value, std::string_view name) {
  return value != nullptr && value->is_object() ? value->find(name) : nullptr;
}
[[nodiscard]] std::string text_of(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_string()) return value->as_string();
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_integer()) return std::to_string(value->as_int());
  return "[object Object]";
}
[[nodiscard]] bool truthy(const Json* value) {
  if (value == nullptr) return false;
  switch (value->kind()) {
    case Json::Kind::Null: return false;
    case Json::Kind::Bool: return value->as_bool();
    case Json::Kind::Int: return value->as_int() != 0;
    case Json::Kind::Real: return value->as_real() != 0.0;
    case Json::Kind::String: return !value->as_string().empty();
    case Json::Kind::Array:
    case Json::Kind::Object: return true;
  }
  return false;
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
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
[[nodiscard]] Json object_json(std::initializer_list<std::pair<std::string_view, Json>> fields) {
  Json::Object object;
  for (const auto& [name, value] : fields) object.emplace_back(std::string(name), value);
  return Json::object(std::move(object));
}
bool split_terms(const Json& query, std::vector<std::string>& terms) {
  if (query.is_null() || !query.is_string()) return false;
  const std::string lowered = lower_ascii(query.as_string());
  std::size_t index = 0;
  while (index < lowered.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(lowered, next);
    if (cp.has_value() && is_ws(*cp)) { index = next; continue; }
    std::string term;
    while (index < lowered.size()) {
      std::size_t step = index;
      const auto current = decode_utf8(lowered, step);
      if (current.has_value() && is_ws(*current)) break;
      const std::size_t advance = current.has_value() ? step : index + 1;
      term.append(lowered, index, advance - index);
      index = advance;
    }
    if (!term.empty()) terms.push_back(std::move(term));
  }
  return true;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> parseSkillRequest(std::string_view raw) {
  const std::string trimmed = trim_ws(raw);
  const auto separator = separator_index(trimmed);
  const std::string_view first = separator.has_value() ? std::string_view(trimmed).substr(0, *separator)
                                                       : std::string_view(trimmed);
  const std::string rest = separator.has_value() ? trim_ws(std::string_view(trimmed).substr(*separator)) : "";
  const std::string verb = lower_ascii(first);
  if (verb.empty()) return object_json({{"kind", Json::string("list")}});
  if (verb == "search") {
    if (rest.empty()) return object_json({{"kind", Json::string("usage")}});
    return object_json({{"kind", Json::string("search")}, {"query", Json::string(rest)}});
  }
  if (verb == "installed") return object_json({{"kind", Json::string("list")}});
  if (verb == "install" || verb == "update" || verb == "learned" || verb == "forget") {
    return object_json({{"kind", Json::string("unsupported")}, {"verb", Json::string(verb)}});
  }
  return object_json({{"kind", Json::string("load")}, {"name", Json::string(std::string(first))},
                      {"instructions", Json::string(rest)}});
}
[[nodiscard]] cppan::Result<std::vector<std::string>> skillSearchTerms(const cppan::Json& query) {
  if (query.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'toLowerCase')"));
  if (!query.is_string()) return cppan::unexpected(type_error("query.toLowerCase is not a function"));
  std::vector<std::string> terms;
  split_terms(query, terms);
  return terms;
}
[[nodiscard]] cppan::Result<cppan::Json> searchSkills(const cppan::Json& rows, const cppan::Json& query) {
  if (query.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'toLowerCase')"));
  if (!query.is_string()) return cppan::unexpected(type_error("query.toLowerCase is not a function"));
  if (!rows.is_array()) return cppan::unexpected(type_error("rows.filter is not a function"));
  std::vector<std::string> terms;
  split_terms(query, terms);
  Json::Array kept;
  for (const Json& row : rows.as_array()) {
    if (terms.empty()) {
      kept.push_back(js_numbers(row));
      continue;
    }
    const std::string haystack = lower_ascii(text_of(field(&row, "name")) + "\n" +
                                             text_of(field(&row, "description")) + "\n" +
                                             text_of(field(&row, "source")));
    bool matches = true;
    for (const std::string& term : terms) {
      if (haystack.find(term) == std::string::npos) { matches = false; break; }
    }
    if (matches) kept.push_back(js_numbers(row));
  }
  return Json::array(std::move(kept));
}
[[nodiscard]] cppan::Result<std::string> formatSkillRows(const cppan::Json& rows,
                                                         const cppan::Json& options) {
  if (options.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'query')"));
  if (!rows.is_array()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
  const Json* query_value = field(&options, "query");
  std::optional<std::string> query;
  if (query_value != nullptr && !query_value->is_null()) {
    if (!query_value->is_string()) return cppan::unexpected(type_error("query.trim is not a function"));
    query = trim_ws(query_value->as_string());
  }
  const std::string skipped = truthy(field(&options, "complete")) ? "" : ", discovery incomplete";
  const std::string count = std::to_string(rows.as_array().size());
  std::string heading;
  if (!query.has_value() || query->empty()) {
    heading = "Skills (" + count + skipped + ") · /skills <name> loads one, /skills search <query> narrows";
  } else {
    heading = "Skills matching \"" + *query + "\" (" + count + skipped + ") · /skills <name> loads one";
  }
  std::string out = heading;
  for (const Json& row : rows.as_array()) {
    const std::string description = text_of(field(&row, "description"));
    out += "\n  " + text_of(field(&row, "name")) + " — " + text_of(field(&row, "source"));
    if (!description.empty()) out += " · " + description;
  }
  return out;
}
}  // namespace skill_search
