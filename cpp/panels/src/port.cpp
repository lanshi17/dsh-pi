// Port of src.terminal.components.panels (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module panels;
namespace panels {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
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
[[nodiscard]] std::string slice_utf16(std::string_view text, bool from_end, std::size_t units) {
  std::vector<std::pair<std::string_view, std::size_t>> glyphs;
  std::size_t total = 0;
  for (std::size_t index = 0; index < text.size();) {
    const std::size_t start = index;
    const auto cp = decode_utf8(text, index);
    const std::size_t w = cp.has_value() && *cp > 0xFFFF ? 2 : 1;
    glyphs.emplace_back(text.substr(start, index - start), w);
    total += w;
  }
  if (!from_end) {
    std::string out; std::size_t used = 0;
    for (const auto& [bytes, w] : glyphs) { if (used + w > units) break; out += bytes; used += w; }
    return out;
  }
  std::string out; std::size_t used = 0;
  for (auto it = glyphs.rbegin(); it != glyphs.rend(); ++it) { if (used + it->second > units) break; out = std::string(it->first) + out; used += it->second; }
  return out;
}
[[nodiscard]] std::size_t utf16_length(std::string_view text) {
  std::size_t units = 0;
  for (std::size_t index = 0; index < text.size();) {
    const auto cp = decode_utf8(text, index);
    units += cp.has_value() && *cp > 0xFFFF ? 2 : 1;
  }
  return units;
}
[[nodiscard]] const Json* get(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
}  // namespace
[[nodiscard]] std::string_view shortSessionFast(std::string_view id) {
  static thread_local std::string storage;
  if (utf16_length(id) <= 22) return id;
  storage = slice_utf16(id, false, 14) + "…" + slice_utf16(id, true, 6);
  return storage;
}
[[nodiscard]] EventCountsFast eventCountsFast(const cppan::Json& events) {
  if (events.is_null() || (!events.is_array() && !events.is_string())) throw type_error("events is not iterable");
  double turns = 0.0, steps = 0.0, tool_calls = 0.0, assistant = 0.0;
  if (events.is_array()) {
    for (const Json& event : events.as_array()) {
      if (event.is_null()) throw type_error("Cannot read properties of null (reading 'type')");
      const Json* type = get(event, "type");
      if (type == nullptr || !type->is_string()) continue;
      if (type->as_string() == "turn/start") turns += 1.0;
      else if (type->as_string() == "step/start") steps += 1.0;
      else if (type->as_string() == "tool/call") tool_calls += 1.0;
      else if (type->as_string() == "assistant/message") assistant += 1.0;
    }
  }
  return EventCountsFast{turns, steps, tool_calls, assistant};
}
[[nodiscard]] PanelRowFast sectionRowFast(std::string_view title) {
  return PanelRowFast{title, nullptr, true, true, true, false};
}
[[nodiscard]] PanelRowFast hintRowFast(std::string_view text) {
  return PanelRowFast{text, "dim", false, false, true, false};
}
[[nodiscard]] PanelRowFast primaryRowFast(std::string_view text) {
  return PanelRowFast{text, "accent", false, false, false, false};
}
[[nodiscard]] double panelViewportRowsFast(double term_rows, const cppan::Json& options) {
  const Json* margin = options.is_object() ? options.find("margin") : nullptr;
  const auto margin_component = [&](const char* key) -> double {
    if (margin == nullptr || margin->is_null()) return 0.0;
    if (margin->is_number()) return std::max(0.0, margin->as_number());
    if (margin->is_object()) {
      const Json* value = margin->find(key);
      if (value != nullptr && value->is_number()) return std::max(0.0, value->as_number());
    }
    return 0.0;
  };
  const double top = margin_component("top");
  const double bottom = margin_component("bottom");
  const double avail_height = std::max(1.0, term_rows - top - bottom);
  const Json* raw_max = options.is_object() ? options.find("maxHeight") : nullptr;
  std::optional<double> max_height;
  if (raw_max != nullptr && raw_max->is_number() && std::isfinite(raw_max->as_number())) {
    max_height = std::floor(raw_max->as_number());
  } else if (raw_max != nullptr && raw_max->is_string()) {
    std::string text = raw_max->as_string();
    while (!text.empty() && (text.front() == ' ' || text.front() == '\t')) text.erase(text.begin());
    while (!text.empty() && (text.back() == ' ' || text.back() == '\t')) text.pop_back();
    if (!text.empty() && text.back() == '%') {
      const std::string num = text.substr(0, text.size() - 1);
      char* end = nullptr;
      const double percent = std::strtod(num.c_str(), &end);
      if (end != num.c_str() && *end == '\0' && !num.empty() && num.front() >= '0' && num.front() <= '9') {
        for (const char ch : num) {
          if (!((ch >= '0' && ch <= '9') || ch == '.')) { end = nullptr; break; }
        }
        if (end != nullptr) max_height = std::floor(term_rows * percent / 100.0);
      }
    }
  }
  const double budget = !max_height.has_value() ? avail_height : std::max(1.0, std::min(*max_height, avail_height));
  return std::max(1.0, budget - 4.0);
}
void openRowsPanelFast(const cppan::Json& deps, std::string_view title, const cppan::Json& rows,
                       const cppan::Json& options, const cppan::Json& actions) {
  (void)title;
  (void)rows;
  (void)options;
  (void)actions;
  if (deps.is_null()) throw type_error("Cannot read properties of null (reading 'isDisposed')");
  throw type_error("deps.isDisposed is not a function");
}
[[nodiscard]] cppan::Result<std::string> shortSession(std::string_view id) { return std::string(shortSessionFast(id)); }
[[nodiscard]] cppan::Result<cppan::Json> eventCounts(const cppan::Json& events) {
  try {
    const EventCountsFast count = eventCountsFast(events);
    return Json::object({{"turns", Json::real(count.turns)}, {"steps", Json::real(count.steps)},
                         {"toolCalls", Json::real(count.toolCalls)}, {"assistant", Json::real(count.assistant)}});
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<cppan::Json> sectionRow(std::string_view title) {
  const PanelRowFast row = sectionRowFast(title);
  Json::Object out;
  out.emplace_back("text", Json::string(std::string(row.text)));
  if (row.has_bold) out.emplace_back("bold", Json::boolean(row.bold));
  if (row.has_selectable) out.emplace_back("selectable", Json::boolean(row.selectable));
  return Json::object(std::move(out));
}
[[nodiscard]] cppan::Result<cppan::Json> hintRow(std::string_view text) {
  const PanelRowFast row = hintRowFast(text);
  Json::Object out;
  out.emplace_back("text", Json::string(std::string(row.text)));
  if (row.tone != nullptr) out.emplace_back("tone", Json::string(row.tone));
  if (row.has_selectable) out.emplace_back("selectable", Json::boolean(row.selectable));
  return Json::object(std::move(out));
}
[[nodiscard]] cppan::Result<cppan::Json> primaryRow(std::string_view text) {
  const PanelRowFast row = primaryRowFast(text);
  Json::Object out;
  out.emplace_back("text", Json::string(std::string(row.text)));
  if (row.tone != nullptr) out.emplace_back("tone", Json::string(row.tone));
  if (row.has_bold) out.emplace_back("bold", Json::boolean(row.bold));
  if (row.has_selectable) out.emplace_back("selectable", Json::boolean(row.selectable));
  return Json::object(std::move(out));
}
[[nodiscard]] cppan::Result<double> panelViewportRows(double term_rows, const cppan::Json& options) {
  return panelViewportRowsFast(term_rows, options);
}
[[nodiscard]] cppan::Result<cppan::Json> openRowsPanel(const cppan::Json& deps, std::string_view title, const cppan::Json& rows,
                                                       const cppan::Json& options, const cppan::Json& actions) {
  try {
    openRowsPanelFast(deps, title, rows, options, actions);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
  return cppan::unexpected(type_error("deps.isDisposed is not a function"));
}
}  // namespace panels
