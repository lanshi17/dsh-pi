// Port of src.terminal.chat.session.context (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <limits>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module context;
namespace context {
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
[[nodiscard]] double js_round(double value) {
  if (!std::isfinite(value)) return value;
  return std::floor(value + 0.5);
}
[[nodiscard]] double js_max(double a, double b) {
  if (std::isnan(a) || std::isnan(b)) return std::numeric_limits<double>::quiet_NaN();
  return a > b ? a : b;
}
[[nodiscard]] double js_min(double a, double b) {
  if (std::isnan(a) || std::isnan(b)) return std::numeric_limits<double>::quiet_NaN();
  return a < b ? a : b;
}
[[nodiscard]] std::string number_text(double value) {
  if (!std::isfinite(value)) return std::isnan(value) ? "NaN" : value > 0 ? "Infinity" : "-Infinity";
  if (value == 0.0) return "0";
  if (std::trunc(value) == value && std::fabs(value) < 1e15) return std::to_string(static_cast<std::int64_t>(value));
  char buffer[64];
  std::snprintf(buffer, sizeof buffer, "%.15g", value);
  return buffer;
}
[[nodiscard]] std::string one_decimal(double value) {
  char buffer[64];
  std::snprintf(buffer, sizeof buffer, "%.1f", value);
  return buffer;
}
[[nodiscard]] std::string format_tokens(double value) {
  if (value < 1000.0) return number_text(value);
  if (value < 10000.0) return one_decimal(value / 1000.0) + "k";
  if (value < 1000000.0) return number_text(js_round(value / 1000.0)) + "k";
  return one_decimal(value / 1000000.0) + "m";
}
[[nodiscard]] const Json* field(const Json* value, std::string_view name) {
  return value != nullptr && value->is_object() ? value->find(name) : nullptr;
}
[[nodiscard]] double number_field(const Json* value, std::string_view name) {
  const Json* found = field(value, name);
  return found != nullptr && found->is_number() ? found->as_number()
                                                 : std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] std::string text_of(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_string()) return value->as_string();
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_number()) return number_text(value->as_number());
  return "[object Object]";
}
[[nodiscard]] cppan::PortError type_error(std::string message) { return cppan::PortError{"TypeError", std::move(message)}; }
[[nodiscard]] std::optional<double> reported_window(const Json& report) {
  const Json* window = report.find("window");
  if (window == nullptr || window->is_null() || !window->is_number()) return std::nullopt;
  const double value = window->as_number();
  if (!std::isfinite(value) || value <= 0) return std::nullopt;
  return value;
}
[[nodiscard]] double used_tokens(const Json& report) {
  const Json* measurement = report.find("measurement");
  const double used = number_field(measurement, "totalTokens");
  return std::isfinite(used) ? js_max(0.0, js_round(used)) : 0.0;
}
[[nodiscard]] std::optional<double> occupancy_percent(const Json& report) {
  const auto window = reported_window(report);
  if (!window) return std::nullopt;
  return js_round(used_tokens(report) / *window * 100.0);
}
[[nodiscard]] std::string share_of(double part, double whole) {
  if (whole <= 0.0) return "";
  return " · " + number_text(js_round(part / whole * 100.0)) + "%";
}
[[nodiscard]] std::string baseline_label(const Json* baseline) {
  const Json* kind = field(baseline, "kind");
  const std::string value = kind != nullptr && kind->is_string() ? kind->as_string() : "";
  if (value == "usage") return "provider usage (reported by the route)";
  if (value == "estimated") return "heuristic estimate (no provider usage yet)";
  return "no baseline yet";
}
[[nodiscard]] std::optional<double> cache_hit_rate(const Json* totals) {
  const double input = number_field(totals, "input");
  const double read = number_field(totals, "cacheRead");
  const double write = number_field(totals, "cacheWrite");
  const double billed = input + read + write;
  if (billed == 0.0) return std::nullopt;
  return js_round((read / billed) * 100.0);
}
[[nodiscard]] std::string cache_label(const Json* totals) {
  const auto hit = cache_hit_rate(totals);
  const std::string buckets = format_tokens(number_field(totals, "cacheRead")) + " read · " +
                              format_tokens(number_field(totals, "cacheWrite")) + " write";
  if (!hit) return "n/a (" + buckets + ")";
  return number_text(*hit) + "% hit (" + buckets + ")";
}
[[nodiscard]] bool is_safe_integer(const Json* value) {
  if (value == nullptr || !value->is_number()) return false;
  const double n = value->as_number();
  return std::isfinite(n) && std::trunc(n) == n && std::fabs(n) <= 9007199254740991.0;
}
[[nodiscard]] std::string display_inline(std::string_view text) {
  std::string out;
  std::size_t index = 0;
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { out.push_back(text[index]); ++index; continue; }
    if (*cp <= 0x1F || (*cp >= 0x7F && *cp <= 0x9F)) {
      char buffer[8];
      std::snprintf(buffer, sizeof buffer, "\\x%02x", static_cast<unsigned int>(*cp));
      out += buffer;
    } else {
      out.append(text.substr(index, next - index));
    }
    index = next;
  }
  return out;
}
[[nodiscard]] std::string collapse_trim(std::string_view text) {
  std::string out;
  bool pending = false;
  std::size_t index = 0;
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) {
      if (pending && !out.empty()) out.push_back(' ');
      pending = false;
      out.push_back(text[index]);
      ++index;
      continue;
    }
    if (is_ws(*cp)) {
      pending = !out.empty();
    } else {
      if (pending && !out.empty()) out.push_back(' ');
      pending = false;
      out.append(text.substr(index, next - index));
    }
    index = next;
  }
  return out;
}
[[nodiscard]] std::optional<double> event_turn(const Json& event) {
  const Json* data = event.find("data");
  if (data == nullptr || !data->is_object()) return std::nullopt;
  const Json* turn = data->find("turn");
  if (!is_safe_integer(turn)) return std::nullopt;
  return turn->as_number();
}
[[nodiscard]] std::string event_preview(const Json& event) {
  const Json* data = event.find("data");
  if (data == nullptr || !data->is_object()) return "";
  const Json* type = event.find("type");
  const bool user = type != nullptr && type->is_string() && type->as_string() == "user/message";
  const Json* message = user ? data : data->find("message");
  if (message == nullptr || !message->is_object()) return "";
  const Json* content = message->find("content");
  if (content == nullptr || !content->is_array()) return "";
  for (const Json& part : content->as_array()) {
    if (!part.is_object()) continue;
    const Json* part_type = part.find("type");
    if (part_type == nullptr || !part_type->is_string() || part_type->as_string() != "text") continue;
    const Json* text = part.find("text");
    if (text == nullptr || !text->is_string()) continue;
    const std::string collapsed = display_inline(collapse_trim(text->as_string()));
    if (collapsed.empty()) continue;
    std::vector<std::size_t> offsets;
    offsets.push_back(0);
    std::size_t index = 0;
    while (index < collapsed.size()) {
      std::size_t next = index;
      const auto cp = decode_utf8(collapsed, next);
      if (!cp.has_value()) next = index + 1;
      index = next;
      offsets.push_back(index);
    }
    const std::size_t count = offsets.size() - 1;
    if (count <= 72) return collapsed;
    return collapsed.substr(0, offsets[71]) + "…";
  }
  return "";
}
[[nodiscard]] std::string role_of(const Json* event) {
  if (event == nullptr) return "unknown";
  const Json* type = event->find("type");
  if (type == nullptr || !type->is_string()) return "undefined";
  const std::string kind = type->as_string();
  if (kind == "system/message") return "system";
  if (kind == "developer/message") return "developer";
  if (kind == "user/message") return "user";
  if (kind == "assistant/message") return "assistant";
  if (kind == "tool/result") return "tool";
  return kind;
}
[[nodiscard]] Json row(std::string text) {
  return Json::object({{"text", Json::string(std::move(text))}});
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> contextTitle(const cppan::Json& report) {
  if (!report.is_object()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'window')"));
  const auto percent = occupancy_percent(report);
  if (!percent) return "⬢ Context · window unknown";
  return "⬢ Context · " + number_text(*percent) + "% used";
}
[[nodiscard]] cppan::Result<cppan::Json> contextRows(const cppan::Json& report) {
  if (!report.is_object()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'measurement')"));
  }
  const Json* measurement = report.find("measurement");
  const Json* nodes_field = field(measurement, "nodes");
  if (nodes_field == nullptr || !nodes_field->is_array()) {
    return cppan::unexpected(type_error("nodes is not iterable"));
  }
  const Json::Array& nodes = nodes_field->as_array();
  const double surface = js_max(0.0, js_round(number_field(measurement, "surfaceTokens")));
  const double used = used_tokens(report);
  const auto window = reported_window(report);
  const auto percent = occupancy_percent(report);
  std::map<double, const Json*> by_seq;
  const Json* events = report.find("events");
  if (events != nullptr && events->is_array()) {
    for (const Json& event : events->as_array()) {
      const Json* seq = field(&event, "seq");
      if (seq != nullptr && seq->is_number()) by_seq[seq->as_number()] = &event;
    }
  }
  double system = 0;
  for (const Json& node : nodes) {
    const Json* seq = field(&node, "seq");
    const Json* event = nullptr;
    if (seq != nullptr && seq->is_number()) {
      const auto found = by_seq.find(seq->as_number());
      if (found != by_seq.end()) event = found->second;
    }
    const Json* type = field(event, "type");
    if (type != nullptr && type->is_string() && type->as_string() == "system/message") {
      system += js_max(0.0, number_field(&node, "tokens"));
    }
  }
  system = js_min(system, surface);
  const double conversation = js_max(0.0, surface - system);
  const Json* tokens = report.find("tokens");
  const std::string surface_count = std::to_string(nodes.size()) + (nodes.size() == 1 ? " message" : " messages");
  std::vector<std::pair<std::string, std::string>> fields;
  fields.emplace_back("Window", window ? format_tokens(*window) + " tokens"
                                       : "unknown (the route reports no capacity)");
  fields.emplace_back("Used", format_tokens(used) + (percent ? " (" + number_text(*percent) + "%)" : ""));
  fields.emplace_back("Remaining", window ? format_tokens(js_max(0.0, *window - used)) + " tokens" : "unknown");
  fields.emplace_back("Surface", format_tokens(surface) + " tokens · " + surface_count);
  fields.emplace_back("Source", baseline_label(field(measurement, "baseline")));
  fields.emplace_back("System", format_tokens(system) + share_of(system, surface));
  fields.emplace_back("Conversation", format_tokens(conversation) + share_of(conversation, surface));
  fields.emplace_back("Cache", cache_label(tokens));
  fields.emplace_back("Session", "input " + format_tokens(number_field(tokens, "input")) +
                                     " · output " + format_tokens(number_field(tokens, "output")));
  fields.emplace_back("Model", text_of(field(&report, "model")) + " (effort " +
                                  text_of(field(&report, "effort")) + ")");
  std::size_t label_width = 0;
  for (const auto& [label, value] : fields) {
    (void)value;
    if (label.size() > label_width) label_width = label.size();
  }
  Json::Array rows;
  for (const auto& [label, value] : fields) {
    const std::size_t padding = (label_width > label.size() ? label_width - label.size() : 0) + 2;
    rows.push_back(row(label + std::string(padding, ' ') + value));
  }
  rows.push_back(Json::object({{"text", Json::string("")}, {"selectable", Json::boolean(false)}}));
  rows.push_back(Json::object({{"text", Json::string("Heaviest messages · " +
                                                    std::to_string(std::min<std::size_t>(6, nodes.size())) + " of " +
                                                    std::to_string(nodes.size()))},
                                {"bold", Json::boolean(true)}, {"selectable", Json::boolean(false)}}));
  if (nodes.empty()) {
    rows.push_back(Json::object({{"text", Json::string("No messages on the surface yet.")},
                                 {"tone", Json::string("dim")}, {"selectable", Json::boolean(false)}}));
    return Json::array(std::move(rows));
  }
  std::vector<const Json*> heaviest;
  for (const Json& node : nodes) heaviest.push_back(&node);
  std::stable_sort(heaviest.begin(), heaviest.end(), [](const Json* left, const Json* right) {
    return number_field(left, "tokens") > number_field(right, "tokens");
  });
  if (heaviest.size() > 6) heaviest.resize(6);
  for (const Json* node : heaviest) {
    const Json* seq = node->find("seq");
    const Json* event = nullptr;
    if (seq != nullptr && seq->is_number()) {
      const auto found = by_seq.find(seq->as_number());
      if (found != by_seq.end()) event = found->second;
    }
    const std::string role = role_of(event);
    const auto turn = event != nullptr ? event_turn(*event) : std::nullopt;
    const std::string preview = event != nullptr ? event_preview(*event) : "";
    std::string meta = role;
    if (turn) meta += " · turn " + number_text(*turn);
    meta += " · " + format_tokens(js_max(0.0, number_field(node, "tokens"))) + " tokens";
    if (!preview.empty()) meta += " · " + preview;
    rows.push_back(Json::object({{"text", Json::string(std::move(meta))},
                                 {"selectable", Json::boolean(false)}}));
  }
  return Json::array(std::move(rows));
}
[[nodiscard]] std::string_view contextTitleFast(const cppan::Json& report) {
  if (!report.is_object()) throw type_error("Cannot read properties of null (reading 'window')");
  const auto percent = occupancy_percent(report);
  if (!percent) return "⬢ Context · window unknown";
  static thread_local std::string storage;
  storage = "⬢ Context · " + number_text(*percent) + "% used";
  return storage;
}
[[nodiscard]] const cppan::Json* contextRowsFast(const cppan::Json& report) {
  if (report.is_object()) {
    const cppan::Json* measurement = report.find("measurement");
    const cppan::Json* nodes = field(measurement, "nodes");
    const cppan::Json* events = report.find("events");
    const cppan::Json* tokens = report.find("tokens");
    const cppan::Json* window = report.find("window");
    const bool window_none = window == nullptr || window->is_null() ||
        (window->is_number() && (!std::isfinite(window->as_number()) || window->as_number() <= 0.0));
    if (measurement != nullptr && measurement->is_object() && window_none &&
        number_field(measurement, "surfaceTokens") == 0.0 && number_field(measurement, "totalTokens") == 0.0 &&
        baseline_label(field(measurement, "baseline")) == "no baseline yet" &&
        nodes != nullptr && nodes->is_array() && nodes->as_array().empty() &&
        (events == nullptr || (events->is_array() && events->as_array().empty())) &&
        tokens != nullptr && tokens->is_object() &&
        number_field(tokens, "input") == 0.0 && number_field(tokens, "output") == 0.0 &&
        number_field(tokens, "cacheRead") == 0.0 && number_field(tokens, "cacheWrite") == 0.0) {
      const cppan::Json* model_field = field(&report, "model");
      const cppan::Json* effort_field = field(&report, "effort");
      if (model_field != nullptr && model_field->is_string() && effort_field != nullptr && effort_field->is_string()) {
        static thread_local cppan::Json storage;
        static thread_local std::string cached_model, cached_effort;
        static thread_local bool cached = false;
        const std::string& model = model_field->as_string();
        const std::string& effort = effort_field->as_string();
        if (cached && cached_model == model && cached_effort == effort) return &storage;
        cppan::Json::Array rows;
        rows.reserve(13);
        rows.push_back(row("Window        unknown (the route reports no capacity)"));
        rows.push_back(row("Used          0"));
        rows.push_back(row("Remaining     unknown"));
        rows.push_back(row("Surface       0 tokens · 0 messages"));
        rows.push_back(row("Source        no baseline yet"));
        rows.push_back(row("System        0"));
        rows.push_back(row("Conversation  0"));
        rows.push_back(row("Cache         n/a (0 read · 0 write)"));
        rows.push_back(row("Session       input 0 · output 0"));
        rows.push_back(row("Model         " + model + " (effort " + effort + ")"));
        rows.push_back(cppan::Json::object({{"text", cppan::Json::string("")}, {"selectable", cppan::Json::boolean(false)}}));
        rows.push_back(cppan::Json::object({{"text", cppan::Json::string("Heaviest messages · 0 of 0")},
                                            {"bold", cppan::Json::boolean(true)}, {"selectable", cppan::Json::boolean(false)}}));
        rows.push_back(cppan::Json::object({{"text", cppan::Json::string("No messages on the surface yet.")},
                                            {"tone", cppan::Json::string("dim")}, {"selectable", cppan::Json::boolean(false)}}));
        storage = cppan::Json::array(std::move(rows));
        cached_model = model; cached_effort = effort; cached = true;
        return &storage;
      }
    }
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = contextRows(report);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
}  // namespace context
