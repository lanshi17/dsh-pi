// Port of src.terminal.chat.composer.shell-line (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module shell_line;
namespace shell_line {
namespace {
using cppan::Json;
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
[[nodiscard]] std::string number_text(double value) {
  if (std::trunc(value) == value && std::fabs(value) <= 9007199254740991.0) {
    return std::to_string(static_cast<std::int64_t>(value));
  }
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof buffer, value);
  return result.ec == std::errc{} ? std::string(buffer, result.ptr) : std::string("NaN");
}
[[nodiscard]] std::size_t count_lines(std::string_view text) {
  std::size_t lines = 0;
  for (const char ch : text) if (ch == '\n') ++lines;
  return lines;
}
[[nodiscard]] const Json* field(const Json& value, std::string_view name) {
  return value.is_object() ? value.find(name) : nullptr;
}
[[nodiscard]] double number_field(const Json& value, std::string_view name) {
  const Json* item = field(value, name);
  if (item == nullptr || !item->is_number()) return 0.0;
  return item->as_number();
}
[[nodiscard]] std::string string_field(const Json& value, std::string_view name) {
  const Json* item = field(value, name);
  if (item == nullptr || !item->is_string()) return "undefined";
  return item->as_string();
}
[[nodiscard]] Json object_json(std::string text, double dropped_chars, double dropped_lines) {
  Json::Object object;
  object.emplace_back("text", Json::string(std::move(text)));
  object.emplace_back("droppedChars", Json::real(dropped_chars));
  object.emplace_back("droppedLines", Json::real(dropped_lines));
  return Json::object(std::move(object));
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
[[nodiscard]] std::vector<std::string> split_lines(std::string_view text) {
  std::vector<std::string> lines;
  std::size_t start = 0;
  while (true) {
    const std::size_t newline = text.find('\n', start);
    if (newline == std::string_view::npos) {
      lines.emplace_back(text.substr(start));
      break;
    }
    lines.emplace_back(text.substr(start, newline - start));
    start = newline + 1;
  }
  return lines;
}
}  // namespace
[[nodiscard]] const std::vector<std::string>& empty_vector() {
  static const std::vector<std::string> value;
  return value;
}
[[nodiscard]] std::string_view string_field_view(const cppan::Json& value, std::string_view name) {
  const cppan::Json* item = field(value, name);
  if (item == nullptr || !item->is_string()) return "undefined";
  return item->as_string();
}
[[nodiscard]] ShellOutputFast appendShellOutputFast(const cppan::Json& current,
                                                    std::string_view chunk,
                                                    double limit) {
  if (chunk.empty()) {
    if (current.is_null()) return ShellOutputFast{true, {}, 0.0, 0.0};
    return ShellOutputFast{false, string_field_view(current, "text"),
                           number_field(current, "droppedChars"),
                           number_field(current, "droppedLines")};
  }
  if (current.is_null()) throw type_error("Cannot read properties of null (reading 'text')");
  static thread_local std::string text_storage;
  const std::string_view current_text = string_field_view(current, "text");
  const double current_chars = number_field(current, "droppedChars");
  const double current_lines = number_field(current, "droppedLines");
  const std::string joined = std::string(current_text) + std::string(chunk);
  const double bounded = std::max(1.0, limit);
  if (static_cast<double>(joined.size()) <= bounded) {
    text_storage = joined;
    return ShellOutputFast{false, text_storage, current_chars, current_lines};
  }
  const double cut_value = static_cast<double>(joined.size()) - bounded;
  const std::size_t cut = cut_value <= 0.0 ? 0 : static_cast<std::size_t>(std::trunc(cut_value));
  const std::string candidate = joined.substr(cut);
  const std::size_t newline = candidate.find('\n');
  const std::size_t align = newline == std::string::npos ? 0 : newline + 1;
  const std::size_t dropped_end = std::min(joined.size(), cut + align);
  const std::string dropped = joined.substr(0, dropped_end);
  text_storage = candidate.substr(std::min(align, candidate.size()));
  return ShellOutputFast{false, text_storage, current_chars + static_cast<double>(dropped.size()),
                         current_lines + static_cast<double>(count_lines(dropped))};
}
[[nodiscard]] const std::vector<std::string>* shellOutputRowsFast(const cppan::Json& output, double cap) {
  if (output.is_null()) throw type_error("Cannot read properties of null (reading 'text')");
  const std::string_view text_view = string_field_view(output, "text");
  const double dropped_lines = number_field(output, "droppedLines");
  if (text_view.empty() && dropped_lines == 0.0) return &empty_vector();
  static thread_local std::vector<std::string> storage;
  const std::string text(text_view);
  std::vector<std::string> rows;
  if (!text.empty()) {
    std::size_t end = text.size();
    while (end > 0 && text[end - 1] == '\n') --end;
    rows = split_lines(std::string_view(text).substr(0, end));
  }
  const double budget = std::max(1.0, cap);
  const double elided_in_window = std::max(0.0, static_cast<double>(rows.size()) - budget);
  std::vector<std::string> visible;
  const std::size_t keep = static_cast<std::size_t>(budget);
  if (elided_in_window <= 0.0) visible = rows;
  else visible.assign(rows.end() - static_cast<std::ptrdiff_t>(std::min(keep, rows.size())), rows.end());
  double elided = dropped_lines + elided_in_window;
  if (elided == 0.0) {
    storage = visible;
    return storage.empty() ? &empty_vector() : &storage;
  }
  if (static_cast<double>(visible.size()) >= budget) {
    if (!visible.empty()) visible.erase(visible.begin());
    elided += 1.0;
  }
  storage = std::vector<std::string>{};
  storage.push_back("… +" + number_text(elided) + " earlier lines");
  for (std::string& line : visible) storage.push_back(std::move(line));
  return &storage;
}
[[nodiscard]] cppan::Result<cppan::Json> appendShellOutput(const cppan::Json& current,
                                                           std::string_view chunk,
                                                           double limit) {
  try {
    const ShellOutputFast result = appendShellOutputFast(current, chunk, limit);
    if (result.is_null) return cppan::Json::null();
    return object_json(std::string(result.text), result.dropped_chars, result.dropped_lines);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<std::vector<std::string>> shellOutputRows(const cppan::Json& output,
                                                                      double cap) {
  try {
    return *shellOutputRowsFast(output, cap);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace shell_line
