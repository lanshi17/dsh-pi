// Port of src.terminal.omp.theme (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module theme;
namespace theme {
namespace {
using cppan::Json;
using Object = Json::Object;
[[nodiscard]] Json opaque_function() { return Json::object({{"$opaque", Json::string("function")}}); }
[[nodiscard]] Json opaque_theme_symbols() { return Json::object({{"$opaque", Json::string("ThemeSymbols")}}); }
[[nodiscard]] Json box_round() {
  Object out;
  out.emplace_back("topLeft", Json::string("╭"));
  out.emplace_back("topRight", Json::string("╮"));
  out.emplace_back("bottomLeft", Json::string("╰"));
  out.emplace_back("bottomRight", Json::string("╯"));
  out.emplace_back("horizontal", Json::string("─"));
  out.emplace_back("vertical", Json::string("│"));
  return Json::object(std::move(out));
}
[[nodiscard]] Json box_sharp() {
  Object out;
  out.emplace_back("topLeft", Json::string("┌"));
  out.emplace_back("topRight", Json::string("┐"));
  out.emplace_back("bottomLeft", Json::string("└"));
  out.emplace_back("bottomRight", Json::string("┘"));
  out.emplace_back("horizontal", Json::string("─"));
  out.emplace_back("vertical", Json::string("│"));
  out.emplace_back("teeDown", Json::string("┬"));
  out.emplace_back("teeUp", Json::string("┴"));
  out.emplace_back("teeLeft", Json::string("┤"));
  out.emplace_back("teeRight", Json::string("├"));
  out.emplace_back("cross", Json::string("┼"));
  return Json::object(std::move(out));
}
[[nodiscard]] Json default_symbols() {
  Object out;
  out.emplace_back("cursor", Json::string(">"));
  out.emplace_back("inputCursor", Json::string("▏"));
  out.emplace_back("boxRound", box_round());
  out.emplace_back("boxSharp", box_sharp());
  out.emplace_back("table", box_sharp());
  out.emplace_back("quoteBorder", Json::string("│"));
  out.emplace_back("hrChar", Json::string("─"));
  Json::Array frames;
  for (const char* frame : {"⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"}) {
    frames.emplace_back(Json::string(frame));
  }
  out.emplace_back("spinnerFrames", Json::array(std::move(frames)));
  return Json::object(std::move(out));
}
[[nodiscard]] Json default_editor_theme() {
  Object out;
  out.emplace_back("symbols", default_symbols());
  out.emplace_back("borderColor", opaque_function());
  return Json::object(std::move(out));
}
void assign(Object& out, std::string key, Json value) {
  for (auto& entry : out) {
    if (entry.first == key) {
      entry.second = std::move(value);
      return;
    }
  }
  out.emplace_back(std::move(key), std::move(value));
}
[[nodiscard]] Json js_value(const Json& value) {
  if (value.is_integer()) return Json::real(value.as_number());
  if (value.is_array()) {
    Json::Array items;
    for (const Json& item : value.as_array()) items.emplace_back(js_value(item));
    return Json::array(std::move(items));
  }
  if (value.is_object()) {
    Object fields;
    for (const auto& [key, item] : value.as_object()) fields.emplace_back(key, js_value(item));
    return Json::object(std::move(fields));
  }
  return value;
}
void add_all(Object& out, const Json& value) {
  if (value.is_object()) {
    for (const auto& [key, item] : value.as_object()) assign(out, key, js_value(item));
  } else if (value.is_array()) {
    for (std::size_t i = 0; i < value.as_array().size(); ++i) {
      assign(out, std::to_string(i), js_value(value.as_array()[i]));
    }
  } else if (value.is_string()) {
    const std::string& text = value.as_string();
    std::size_t index = 0, unit = 0;
    while (index < text.size()) {
      const unsigned char first = static_cast<unsigned char>(text[index]);
      const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2
                              : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 1;
      const std::size_t safe = index + length <= text.size() ? length : 1;
      assign(out, std::to_string(unit), Json::string(text.substr(index, safe)));
      index += safe;
      ++unit;
    }
  }
}
[[nodiscard]] const Json* prop(const Json& value, std::string_view key) {
  if (value.is_object()) return value.find(key);
  return nullptr;
}
[[nodiscard]] const Json* nonnull_prop(const Json& value, std::string_view key) {
  const Json* found = prop(value, key);
  if (found == nullptr || found->is_null()) return nullptr;
  return found;
}
[[nodiscard]] Json normalize_impl(const Json& theme) {
  const Json raw = theme.is_null() ? default_editor_theme() : theme;
  const Json* raw_symbols = prop(raw, "symbols");
  const Json supplied_symbols = (raw_symbols == nullptr || raw_symbols->is_null()) ? default_symbols() : *raw_symbols;
  const Json defaults = default_symbols();
  Object merged;
  add_all(merged, defaults);
  add_all(merged, supplied_symbols);
  const Json* box_round_value = nonnull_prop(supplied_symbols, "boxRound");
  assign(merged, "boxRound", box_round_value != nullptr ? js_value(*box_round_value) : *defaults.find("boxRound"));
  const Json* box_sharp_value = nonnull_prop(supplied_symbols, "boxSharp");
  assign(merged, "boxSharp", box_sharp_value != nullptr ? js_value(*box_sharp_value) : *defaults.find("boxSharp"));
  const Json* table_value = nonnull_prop(supplied_symbols, "table");
  if (table_value == nullptr) table_value = nonnull_prop(supplied_symbols, "boxSharp");
  assign(merged, "table", table_value != nullptr ? js_value(*table_value) : *defaults.find("table"));
  const Json* frames_value = nonnull_prop(supplied_symbols, "spinnerFrames");
  assign(merged, "spinnerFrames", frames_value != nullptr ? js_value(*frames_value) : *defaults.find("spinnerFrames"));
  Object out;
  add_all(out, raw);
  assign(out, "symbols", Json::object(std::move(merged)));
  const Json* border = nonnull_prop(raw, "borderColor");
  assign(out, "borderColor", border != nullptr ? js_value(*border) : opaque_function());
  return Json::object(std::move(out));
}
[[nodiscard]] bool is_function_marker(const Json& value) {
  if (!value.is_object()) return false;
  const Json* marker = value.find("$opaque");
  return marker != nullptr && marker->is_string() && marker->as_string() == "function";
}
[[nodiscard]] std::string describe_value(const Json& value) {
  if (value.is_string()) return "\"" + value.as_string() + "\"";
  if (value.is_bool()) return value.as_bool() ? "true" : "false";
  if (value.is_number()) {
    const double number = value.as_number();
    if (number == static_cast<double>(static_cast<long long>(number))) {
      return std::to_string(static_cast<long long>(number));
    }
    return std::to_string(number);
  }
  if (value.is_array()) return "an instance of Array";
  if (value.is_object()) return "an instance of Object";
  return "null";
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> normalizeEditorTheme(const cppan::Json& theme) {
  return normalize_impl(theme);
}
[[nodiscard]] cppan::Result<cppan::Json> defaultSelectTheme(const cppan::Json& editorTheme) {
  const Json normalized = normalize_impl(editorTheme);
  const Json* symbols = normalized.find("symbols");
  Object out;
  out.emplace_back("selectedPrefix", opaque_function());
  out.emplace_back("selectedText", opaque_function());
  out.emplace_back("description", opaque_function());
  out.emplace_back("scrollInfo", opaque_function());
  out.emplace_back("noMatch", opaque_function());
  out.emplace_back("symbols", symbols != nullptr ? *symbols : default_symbols());
  return Json::object(std::move(out));
}
[[nodiscard]] cppan::Result<cppan::Json> editorThemeAdapter(const cppan::Json& rawTheme) {
  const Json normalized = normalize_impl(rawTheme);
  const Json* border = normalized.find("borderColor");
  if (border == nullptr || !is_function_marker(*border)) {
    return cppan::unexpected(cppan::PortError{
        "TypeError",
        "editorTheme.borderColor is not a function. (In 'editorTheme.borderColor(\"x\")', 'editorTheme.borderColor' is " +
            (border != nullptr ? describe_value(*border) : std::string("undefined")) + ")"});
  }
  Object out;
  out.emplace_back("name", Json::string("dsh-pi-editor"));
  out.emplace_back("dark", Json::boolean(true));
  out.emplace_back("depth", Json::string("16"));
  out.emplace_back("italics", Json::boolean(true));
  out.emplace_back("style", opaque_function());
  out.emplace_back("fg", opaque_function());
  out.emplace_back("fgResolved", opaque_function());
  out.emplace_back("bg", opaque_function());
  out.emplace_back("palette", opaque_function());
  out.emplace_back("has", opaque_function());
  out.emplace_back("fgSgr", opaque_function());
  out.emplace_back("hex", opaque_function());
  out.emplace_back("symbols", opaque_theme_symbols());
  return Json::object(std::move(out));
}
}  // namespace theme
