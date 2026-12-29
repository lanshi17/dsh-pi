// Port of src.terminal.chat.session.session-family (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module session_family;
namespace session_family {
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
[[nodiscard]] std::string number_text(double value) {
  if (!std::isfinite(value)) return std::isnan(value) ? "NaN" : value > 0 ? "Infinity" : "-Infinity";
  if (value == 0.0) return "0";
  if (std::trunc(value) == value && std::fabs(value) < 1e15) {
    return std::to_string(static_cast<std::int64_t>(value));
  }
  return std::to_string(value);
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_string()) return value->as_string();
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_number()) return number_text(value->as_number());
  if (value->is_array()) return "";
  if (value->is_object()) return "[object Object]";
  return "undefined";
}
[[nodiscard]] const Json* field(const Json* value, std::string_view name) {
  return value != nullptr && value->is_object() ? value->find(name) : nullptr;
}
[[nodiscard]] bool is_number_field(const Json* value) {
  return value != nullptr && value->is_number();
}
[[nodiscard]] std::string collapse_prompt(std::string_view text) {
  std::string out;
  bool pending_space = false;
  std::size_t index = 0;
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) {
      if (pending_space && !out.empty()) out.push_back(' ');
      pending_space = false;
      out.push_back(text[index]);
      index += 1;
      continue;
    }
    const bool blank = is_ws(*cp) || *cp <= 0x1F || (*cp >= 0x7F && *cp <= 0x9F);
    if (blank) {
      pending_space = !out.empty();
    } else {
      if (pending_space && !out.empty()) out.push_back(' ');
      pending_space = false;
      out.append(text.substr(index, next - index));
    }
    index = next;
  }
  return out;
}
[[nodiscard]] std::size_t utf16_length(std::string_view text) {
  std::size_t units = 0;
  std::size_t index = 0;
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { ++units; ++index; continue; }
    units += *cp > 0xFFFF ? 2 : 1;
    index = next;
  }
  return units;
}
[[nodiscard]] std::string utf16_prefix(std::string_view text, std::size_t target) {
  std::size_t units = 0;
  std::size_t index = 0;
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) {
      if (units >= target) break;
      ++units;
      index += 1;
      continue;
    }
    const std::size_t width = *cp > 0xFFFF ? 2 : 1;
    if (units + width > target) break;
    units += width;
    index = next;
  }
  return std::string(text.substr(0, index));
}
[[nodiscard]] double to_limit(const Json& limit) {
  if (limit.is_null()) return 0.0;
  if (limit.is_bool()) return limit.as_bool() ? 1.0 : 0.0;
  if (limit.is_number()) return limit.as_number();
  if (limit.is_string()) return std::numeric_limits<double>::quiet_NaN();
  return std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
[[nodiscard]] cppan::PortError error(std::string message) {
  return cppan::PortError{"Error", std::move(message)};
}
[[nodiscard]] const std::string* first_text(const Json* data) {
  const Json* content = field(data, "content");
  if (content == nullptr || !content->is_array()) return nullptr;
  for (const Json& block : content->as_array()) {
    if (!block.is_object()) continue;
    const Json* type = block.find("type");
    const Json* text = block.find("text");
    if (type != nullptr && type->is_string() && type->as_string() == "text" &&
        text != nullptr && text->is_string()) {
      return &text->as_string();
    }
  }
  return nullptr;
}
[[nodiscard]] bool is_human_prompt(const Json& event) {
  const Json* type = field(&event, "type");
  if (type == nullptr || !type->is_string() || type->as_string() != "user/message") return false;
  const Json* data = field(&event, "data");
  const Json* source = field(data, "source");
  const Json* kind = field(source, "kind");
  if (kind == nullptr || !kind->is_string() || kind->as_string() != "user") return false;
  const std::string* text = first_text(data);
  return text != nullptr && !text->starts_with('<');
}
[[nodiscard]] std::string snippet_value(std::string_view text, double limit) {
  const std::string collapsed = collapse_prompt(text);
  const std::size_t length = utf16_length(collapsed);
  if (static_cast<double>(length) <= limit) return collapsed;
  double end = limit - 1.0;
  if (!std::isfinite(end)) end = end > 0 ? static_cast<double>(length) : 0.0;
  // JS String.prototype.slice(0, end): integer conversion, negative counts from end.
  const double truncated = end < 0 ? std::ceil(end) : std::floor(end);
  double target = truncated;
  if (target < 0) target = static_cast<double>(length) + target;
  if (target < 0) target = 0;
  if (target > static_cast<double>(length)) target = static_cast<double>(length);
  return utf16_prefix(collapsed, static_cast<std::size_t>(target)) + "…";
}
[[nodiscard]] bool is_safe_integer(const Json* value) {
  if (value == nullptr || !value->is_number()) return false;
  const double n = value->as_number();
  return std::isfinite(n) && std::trunc(n) == n && std::fabs(n) <= 9007199254740991.0;
}
[[nodiscard]] bool same_number(const Json* left, double right) {
  return left != nullptr && left->is_number() && left->as_number() == right;
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> snippet(std::string_view text, const cppan::Json& limit) {
  return snippet_value(text, to_limit(limit));
}
[[nodiscard]] cppan::Result<cppan::Json> turnChoices(const cppan::Json& events) {
  if (!events.is_array()) return cppan::unexpected(type_error("events is not iterable"));
  Json::Array choices;
  const Json* pending_turn = nullptr;
  std::optional<double> pending_turn_number;
  double pending_at = 0;
  bool pending = false;
  for (const Json& event : events.as_array()) {
    if (!event.is_object()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'type')"));
    const Json* type = event.find("type");
    const std::string kind = type != nullptr && type->is_string() ? type->as_string() : "";
    if (type != nullptr && type->is_string() && kind == "turn/start") {
      const Json* data = event.find("data");
      if (data == nullptr || !data->is_object()) {
        return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'turn')"));
      }
      pending_turn = data->find("turn");
      if (is_number_field(pending_turn)) {
        pending = true;
        pending_turn_number = pending_turn->as_number();
        const Json* at = event.find("time");
        pending_at = at != nullptr && at->is_number() ? at->as_number()
                                                      : std::numeric_limits<double>::quiet_NaN();
      } else {
        pending = false;
      }
      continue;
    }
    if (type != nullptr && type->is_string() && kind == "turn/end") {
      pending = false;
      continue;
    }
    if (!pending || !is_human_prompt(event)) continue;
    const Json* data = event.find("data");
    const std::string* text = first_text(data);
    if (text == nullptr) continue;
    Json::Object choice;
    choice.emplace_back("turn", Json::real(*pending_turn_number));
    choice.emplace_back("at", Json::real(pending_at));
    choice.emplace_back("snippet", Json::string(snippet_value(*text, 60.0)));
    choices.push_back(Json::object(std::move(choice)));
    pending = false;
  }
  return Json::array(std::move(choices));
}
[[nodiscard]] cppan::Result<double> forkBoundary(const cppan::Json& events, const cppan::Json& boundary) {
  if (!events.is_array()) return cppan::unexpected(type_error("events is not iterable"));
  const auto& list = events.as_array();
  for (std::size_t index = 0; index < list.size(); ++index) {
    const Json* seq = field(&list[index], "seq");
    if (seq == nullptr || !seq->is_number() || seq->as_number() != static_cast<double>(index)) {
      return cppan::unexpected(error("session log is not contiguous at seq " + js_string(seq) +
                                     " (expected " + std::to_string(index) + ")"));
    }
  }
  if (list.empty()) return cppan::unexpected(error("nothing to fork: this session has no events yet"));
  bool has_turn = false;
  for (const Json& event : list) {
    const Json* type = field(&event, "type");
    if (type != nullptr && type->is_string() && type->as_string() == "turn/start") { has_turn = true; break; }
  }
  if (!has_turn) return cppan::unexpected(error("nothing to fork: this session has no completed turn"));
  double end = static_cast<double>(list.size() - 1);
  if (!boundary.is_null()) {
    if (!is_safe_integer(&boundary) || boundary.as_number() < 0) {
      return cppan::unexpected(error("fork boundary must be a non-negative integer, got " + js_string(&boundary)));
    }
    end = boundary.as_number();
  }
  if (end >= static_cast<double>(list.size())) {
    return cppan::unexpected(error("fork boundary " + number_text(end) + " is past the last event (" +
                                   std::to_string(list.size() - 1) + ")"));
  }
  const std::size_t cut = static_cast<std::size_t>(end);
  const Json* last_turn = nullptr;
  for (std::size_t index = 0; index <= cut; ++index) {
    const Json* type = field(&list[index], "type");
    if (type != nullptr && type->is_string() &&
        (type->as_string() == "turn/start" || type->as_string() == "turn/end")) {
      last_turn = &list[index];
    }
  }
  if (last_turn != nullptr) {
    const Json* type = last_turn->find("type");
    if (type != nullptr && type->is_string() && type->as_string() == "turn/start") {
      const Json* data = last_turn->find("data");
      const Json* turn = field(data, "turn");
      return cppan::unexpected(error("cannot fork at " + number_text(end) +
                                     ": it ends inside open turn " + js_string(turn)));
    }
  }
  return end;
}
[[nodiscard]] cppan::Result<double> rewindBoundary(const cppan::Json& events, double turn) {
  if (!events.is_array()) return cppan::unexpected(type_error("events is not iterable"));
  if (!std::isfinite(turn) || std::trunc(turn) != turn || turn < 1) {
    return cppan::unexpected(error("turn must be a positive integer, got " + number_text(turn)));
  }
  for (const Json& event : events.as_array()) {
    const Json* type = field(&event, "type");
    const Json* data = field(&event, "data");
    const Json* value = field(data, "turn");
    if (type != nullptr && type->is_string() && type->as_string() == "turn/start" &&
        same_number(value, turn)) {
      const Json* seq = field(&event, "seq");
      const double position = seq != nullptr && seq->is_number() ? seq->as_number() : 0.0;
      if (position == 0.0) return cppan::unexpected(error("cannot rewind before the first turn"));
      return position - 1.0;
    }
  }
  return cppan::unexpected(error("no turn " + number_text(turn) + " in this session"));
}
[[nodiscard]] cppan::Result<cppan::Json> familyEntries(const cppan::Json& records, std::string_view currentId) {
  if (!records.is_array()) return cppan::unexpected(type_error("records is not iterable"));
  const auto& list = records.as_array();
  std::vector<std::pair<std::string, const Json*>> by_id;
  for (const Json& record : list) {
    const Json* header = field(&record, "header");
    const std::string id = js_string(field(header, "id"));
    bool updated = false;
    for (auto& entry : by_id) {
      if (entry.first == id) { entry.second = &record; updated = true; break; }
    }
    if (!updated) by_id.emplace_back(id, &record);
  }
  auto parent_of = [&](const std::string& id) -> std::optional<std::string> {
    for (const auto& entry : by_id) {
      if (entry.first != id) continue;
      const Json* header = field(entry.second, "header");
      const Json* parent = field(header, "parentSession");
      if (parent == nullptr) return std::nullopt;
      return js_string(parent);
    }
    return std::nullopt;
  };
  std::set<std::string> ancestors;
  std::optional<std::string> cursor = parent_of(std::string(currentId));
  for (int guard = 0; cursor.has_value() && guard < 64; ++guard) {
    if (ancestors.contains(*cursor)) break;
    ancestors.insert(*cursor);
    cursor = parent_of(*cursor);
  }
  std::set<std::string> descendants;
  for (const Json& record : list) {
    const Json* header = field(&record, "header");
    const std::string id = js_string(field(header, "id"));
    if (id == currentId) continue;
    std::set<std::string> seen{id};
    std::optional<std::string> walk = parent_of(id);
    while (walk.has_value() && !seen.contains(*walk)) {
      seen.insert(*walk);
      if (*walk == currentId) { descendants.insert(id); break; }
      walk = parent_of(*walk);
    }
  }
  std::vector<std::pair<double, Json>> entries;
  for (const Json& record : list) {
    const Json* header = field(&record, "header");
    const std::string id = js_string(field(header, "id"));
    const char* relation = id == currentId ? "current" : ancestors.contains(id) ? "parent"
                         : descendants.contains(id) ? "child" : nullptr;
    if (relation == nullptr) continue;
    Json::Object item;
    item.emplace_back("id", Json::string(id));
    item.emplace_back("relation", Json::string(relation));
    const Json* parent = field(header, "parentSession");
    if (parent != nullptr) item.emplace_back("parent", Json::string(js_string(parent)));
    const Json* created = field(header, "createdAt");
    const double stamp = created != nullptr && created->is_number() ? created->as_number() : 0.0;
    item.emplace_back("createdAt", Json::real(stamp));
    entries.emplace_back(stamp, Json::object(std::move(item)));
  }
  std::stable_sort(entries.begin(), entries.end(), [](const auto& left, const auto& right) {
    return left.first < right.first;
  });
  Json::Array out;
  for (auto& entry : entries) out.push_back(std::move(entry.second));
  return Json::array(std::move(out));
}
[[nodiscard]] cppan::Result<cppan::Json> familyRows(const cppan::Json& entries, const cppan::Json& titles,
                                                    const cppan::Json& clock) {
  if (!entries.is_array()) {
    return cppan::unexpected(type_error(entries.is_null() ? "Cannot read properties of null (reading 'map')"
                                                          : "entries.map is not a function"));
  }
  if (entries.as_array().empty()) return Json::array();
  if (titles.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'get')"));
  }
  // JSON cannot supply the Map and formatter closure the original receives.
  (void)clock;
  return cppan::unexpected(type_error("titles.get is not a function"));
}
}  // namespace session_family
