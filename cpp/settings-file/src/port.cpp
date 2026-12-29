// Port of src.terminal.core.settings-file (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <iterator>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
#include "cppan/security_support.hpp"
module settings_file;
namespace settings_file {
namespace {
using cppan::Json;
using ::write_atomic;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] Json js_numbers(Json value) {
  if (value.is_integer()) return Json::real(static_cast<double>(value.as_int()));
  if (value.is_array()) { Json::Array items; for (const Json& item : value.as_array()) items.push_back(js_numbers(item)); return Json::array(std::move(items)); }
  if (value.is_object()) { Json::Object fields; for (const auto& [name, item] : value.as_object()) fields.emplace_back(name, js_numbers(item)); return Json::object(std::move(fields)); }
  return value;
}
[[nodiscard]] const Json* get(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
[[nodiscard]] bool truthy(const Json* value) {
  if (value == nullptr || value->is_null()) return false;
  if (value->is_bool()) return value->as_bool();
  if (value->is_number()) return value->as_number() != 0.0 && !std::isnan(value->as_number());
  if (value->is_string()) return !value->as_string().empty();
  return true;
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_string()) return value->as_string();
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_number()) { char buf[64]; const double n = value->as_number(); if (std::floor(n) == n && std::fabs(n) < 1e21) std::snprintf(buf, sizeof(buf), "%.0f", n); else std::snprintf(buf, sizeof(buf), "%.15g", n); return buf; }
  return "[object Object]";
}
[[nodiscard]] int visible_width(std::string_view text) {
  int width = 0;
  for (std::size_t index = 0; index < text.size();) {
    const auto first = static_cast<unsigned char>(text[index]);
    const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 1;
    const std::size_t len = index + length > text.size() ? 1 : length;
    std::uint32_t cp = len == 1 ? first : (first & (len == 2 ? 0x1F : len == 3 ? 0x0F : 0x07));
    for (std::size_t off = 1; off < len; ++off) cp = (cp << 6) | (static_cast<unsigned char>(text[index + off]) & 0x3F);
    if (!(cp <= 0x1F || (cp >= 0x7F && cp <= 0x9F) || (cp >= 0x300 && cp <= 0x36F))) {
      if ((cp >= 0x1100 && cp <= 0x115F) || (cp >= 0x2E80 && cp <= 0xA4CF) || (cp >= 0xAC00 && cp <= 0xD7A3) ||
          (cp >= 0xF900 && cp <= 0xFAFF) || (cp >= 0x1F300 && cp <= 0x1FAFF) || (cp >= 0xFF00 && cp <= 0xFF60)) width += 2;
      else width += 1;
    }
    index += len;
  }
  return width;
}
[[nodiscard]] std::string join_settings_path(std::string_view home) {
  const bool absolute = !home.empty() && home.front() == '/';
  std::vector<std::string> segments;
  const auto add = [&](std::string_view text) {
    for (std::size_t start = 0; start <= text.size();) {
      const std::size_t slash = text.find('/', start);
      const std::string seg = slash == std::string_view::npos ? std::string(text.substr(start)) : std::string(text.substr(start, slash - start));
      if (seg == "..") { if (!segments.empty()) segments.pop_back(); }
      else if (!seg.empty() && seg != ".") segments.push_back(seg);
      if (slash == std::string_view::npos) break;
      start = slash + 1;
    }
  };
  add(home);
  segments.push_back(".dsh-pi");
  segments.push_back("settings.json");
  std::string out = absolute ? "/" : "";
  for (std::size_t i = 0; i < segments.size(); ++i) { if (i > 0) out += "/"; out += segments[i]; }
  return out;
}
[[nodiscard]] bool is_known_palette(const std::string& value) {
  return value == "violet" || value == "ansi" || value == "nord" || value == "solarized" || value == "gruvbox";
}
[[nodiscard]] const char* language_name(const Json* lang) {
  if (lang != nullptr && lang->is_string()) {
    if (lang->as_string() == "en") return "English";
    if (lang->as_string() == "zh") return "中文";
  }
  return nullptr;
}
[[nodiscard]] Json row_object(const char* key, const char* label, const std::string& value, bool live) {
  return Json::object({{"key", Json::string(key)}, {"label", Json::string(label)}, {"value", Json::string(value)}, {"live", Json::boolean(live)}});
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> settingsFilePath(std::string_view home) { return join_settings_path(home); }
[[nodiscard]] cppan::Result<cppan::Json> readTuiSettings(std::string_view file) {
  std::ifstream input(std::string(file), std::ios::binary);
  if (!input) return Json::object();
  std::string content;
  try { content.assign((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>()); }
  catch (...) { return Json::object(); }
  if (!input.eof() && input.fail()) return Json::object();
  Json parsed = Json::null();
  try { parsed = cppan::parse(content); } catch (...) { return Json::object(); }
  if (!parsed.is_object() || parsed.is_array()) return Json::object();
  Json::Object result;
  for (const char* key : {"fullscreen", "mouseTracking", "fullscreenExitTranscript", "showReasoning", "showHardwareCursor", "vim", "promptPrediction", "autoPreview"}) {
    const Json* field = parsed.find(key);
    if (field != nullptr && field->is_bool()) result.emplace_back(key, *field);
  }
  const Json* lang = parsed.find("lang");
  if (lang != nullptr && lang->is_string() && (lang->as_string() == "en" || lang->as_string() == "zh")) result.emplace_back("lang", *lang);
  const Json* notify = parsed.find("notify");
  if (notify != nullptr && notify->is_string() && (notify->as_string() == "off" || notify->as_string() == "osc9" || notify->as_string() == "bell")) result.emplace_back("notify", *notify);
  const Json* activity = parsed.find("activity");
  if (activity != nullptr && activity->is_string() && (activity->as_string() == "ohm" || activity->as_string() == "dots" || activity->as_string() == "braille")) result.emplace_back("activity", *activity);
  const Json* palette = parsed.find("palette");
  if (palette != nullptr && palette->is_string() && is_known_palette(palette->as_string())) result.emplace_back("palette", *palette);
  return js_numbers(Json::object(std::move(result)));
}
[[nodiscard]] cppan::Result<cppan::Json> mergeTuiSettings(const cppan::Json& config, const cppan::Json& settings) {
  if (settings.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'fullscreen')"));
  Json::Object fields;
  if (config.is_object()) {
    for (const auto& [name, item] : config.as_object()) fields.emplace_back(name, js_numbers(item));
  } else if (config.is_array()) {
    for (std::size_t i = 0; i < config.as_array().size(); ++i) fields.emplace_back(std::to_string(i), js_numbers(config.as_array()[i]));
  } else if (config.is_string()) {
    for (std::size_t i = 0; i < config.as_string().size(); ++i) fields.emplace_back(std::to_string(i), Json::string(config.as_string().substr(i, 1)));
  }
  const auto set_field = [&](const char* key, const Json* value) {
    if (value == nullptr) return;
    for (auto& [name, existing] : fields) if (name == key) { existing = *value; return; }
    fields.emplace_back(key, *value);
  };
  for (const char* key : {"fullscreen", "mouseTracking", "fullscreenExitTranscript", "showReasoning", "showHardwareCursor", "vim", "promptPrediction", "autoPreview", "notify", "activity"})
    set_field(key, get(settings, key));
  const Json* palette = get(settings, "palette");
  if (palette != nullptr) {
    Json::Object theme_fields;
    if (config.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'theme')"));
    const Json* theme = config.is_object() ? config.find("theme") : nullptr;
    if (theme != nullptr && theme->is_object()) {
      for (const auto& [name, item] : theme->as_object()) theme_fields.emplace_back(name, name == "palette" ? *palette : js_numbers(item));
    }
    bool has_palette = false;
    for (const auto& [name, item] : theme_fields) { (void)item; if (name == "palette") has_palette = true; }
    if (!has_palette) theme_fields.emplace_back("palette", *palette);
    bool theme_found = false;
    for (auto& [name, existing] : fields) if (name == "theme") { existing = Json::object(std::move(theme_fields)); theme_found = true; break; }
    if (!theme_found) fields.emplace_back("theme", Json::object(std::move(theme_fields)));
  }
  return Json::object(std::move(fields));
}
[[nodiscard]] cppan::Result<cppan::Json> settingsSnapshot(const cppan::Json& config) {
  if (config.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'fullscreen')"));
  const auto or_default = [&](const char* key, Json fallback) -> Json {
    const Json* value = get(config, key);
    return (value == nullptr || value->is_null()) ? std::move(fallback) : *value;
  };
  Json palette;
  const Json* theme = get(config, "theme");
  if (theme != nullptr && theme->is_object()) {
    const Json* value = theme->find("palette");
    palette = (value == nullptr || value->is_null()) ? Json::string("violet") : *value;
  } else {
    palette = Json::string("violet");
  }
  return js_numbers(Json::object({
    {"lang", Json::string("en")},
    {"fullscreen", or_default("fullscreen", Json::boolean(false))},
    {"mouseTracking", or_default("mouseTracking", Json::boolean(false))},
    {"fullscreenExitTranscript", or_default("fullscreenExitTranscript", Json::boolean(true))},
    {"showReasoning", or_default("showReasoning", Json::boolean(true))},
    {"showHardwareCursor", or_default("showHardwareCursor", Json::boolean(false))},
    {"vim", or_default("vim", Json::boolean(false))},
    {"promptPrediction", or_default("promptPrediction", Json::boolean(true))},
    {"autoPreview", or_default("autoPreview", Json::boolean(true))},
    {"notify", or_default("notify", Json::string("off"))},
    {"activity", or_default("activity", Json::string("ohm"))},
    {"palette", palette}}));
}
[[nodiscard]] cppan::Result<cppan::Json> toggleSetting(const cppan::Json& snapshot, const cppan::Json& key) {
  if (!key.is_string()) return opaque_undefined();
  const std::string& name = key.as_string();
  const auto flip = [&](const char* key_name) -> cppan::Result<cppan::Json> {
    if (snapshot.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading '" + std::string(key_name) + "')"));
    const bool value = truthy(get(snapshot, key_name));
    Json::Object out; out.emplace_back(key_name, Json::boolean(!value));
    return Json::object(std::move(out));
  };
  if (name == "fullscreen" || name == "mouseTracking" || name == "fullscreenExitTranscript" || name == "showReasoning" ||
      name == "showHardwareCursor" || name == "vim" || name == "promptPrediction" || name == "autoPreview") return flip(name.c_str());
  if (name == "lang") {
    if (snapshot.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'lang')"));
    const Json* lang = get(snapshot, "lang");
    const std::string value = lang != nullptr && lang->is_string() && lang->as_string() == "zh" ? "zh" : lang != nullptr && lang->is_string() && lang->as_string() == "en" ? "en" : "";
    return Json::object({{"lang", Json::string(value == "en" ? "zh" : "en")}});
  }
  if (name == "notify") {
    if (snapshot.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'notify')"));
    const Json* notify = get(snapshot, "notify");
    const std::string value = notify != nullptr && notify->is_string() ? notify->as_string() : "";
    return Json::object({{"notify", Json::string(value == "off" ? "osc9" : value == "osc9" ? "bell" : "off")}});
  }
  if (name == "activity") {
    if (snapshot.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'activity')"));
    const Json* activity = get(snapshot, "activity");
    const std::string value = activity != nullptr && activity->is_string() ? activity->as_string() : "";
    return Json::object({{"activity", Json::string(value == "ohm" ? "dots" : value == "dots" ? "braille" : "ohm")}});
  }
  if (name == "palette") {
    if (snapshot.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'palette')"));
    const Json* palette = get(snapshot, "palette");
    const std::string value = palette != nullptr && palette->is_string() ? palette->as_string() : "";
    static const char* flavors[] = {"violet", "ansi", "nord", "solarized", "gruvbox"};
    int index = -1;
    for (int i = 0; i < 5; ++i) if (value == flavors[i]) index = i;
    return Json::object({{"palette", Json::string(flavors[(index + 1) % 5])}});
  }
  return opaque_undefined();
}
[[nodiscard]] cppan::Result<cppan::Json> settingsRows(const cppan::Json& snapshot) {
  if (snapshot.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'fullscreen')"));
  const auto boolean = [&](const char* key) { return truthy(get(snapshot, key)); };
  const Json* lang = get(snapshot, "lang");
  const char* lang_name = language_name(lang);
  if (lang_name == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'settings')"));
  const Json* notify = get(snapshot, "notify");
  const Json* activity = get(snapshot, "activity");
  const Json* palette = get(snapshot, "palette");
  const auto value_or_undefined = [](const Json* value) { return value != nullptr ? *value : opaque_undefined(); };
  const Json::Array rows = {
    row_object("fullscreen", "Full screen (alternate buffer)", boolean("fullscreen") ? "on" : "off", false),
    row_object("fullscreenExitTranscript", "Replay transcript on exit", boolean("fullscreenExitTranscript") ? "on" : "off", false),
    row_object("showReasoning", "Reasoning phase indicator", boolean("showReasoning") ? "shown" : "hidden", true),
    Json::object({{"key", Json::string("lang")}, {"label", Json::string("Language")}, {"value", Json::string(lang_name)}, {"live", Json::boolean(true)}}),
    Json::object({{"key", Json::string("palette")}, {"label", Json::string("Palette flavor")}, {"value", value_or_undefined(palette)}, {"live", Json::boolean(true)}}),
    row_object("showHardwareCursor", "Hardware cursor", boolean("showHardwareCursor") ? "on" : "off", false),
    row_object("vim", "Vim keybindings", boolean("vim") ? "on" : "off", true),
    row_object("promptPrediction", "Prompt prediction", boolean("promptPrediction") ? "on" : "off", true),
    row_object("autoPreview", "Auto-open changed files", boolean("autoPreview") ? "on" : "off", true),
    Json::object({{"key", Json::string("notify")}, {"label", Json::string("Task notifications")}, {"value", (notify != nullptr && notify->is_string() && notify->as_string() == "off") ? Json::string("off") : value_or_undefined(notify)}, {"live", Json::boolean(true)}}),
    Json::object({{"key", Json::string("activity")}, {"label", Json::string("Working indicator")}, {"value", value_or_undefined(activity)}, {"live", Json::boolean(true)}}),
    row_object("mouseTracking", "Capture mouse in full screen", boolean("mouseTracking") ? "on" : "off", false),
  };
  return js_numbers(Json::array(rows));
}
[[nodiscard]] cppan::Result<cppan::Json> formatSettingsPanelRows(const cppan::Json& rows, const cppan::Json& extras) {
  if (rows.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'map')"));
  if (!rows.is_array()) return cppan::unexpected(type_error("rows.map is not a function"));
  if (extras.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'map')"));
  if (!extras.is_array()) return cppan::unexpected(type_error("extras.map is not a function"));
  std::size_t col_width = 0;
  for (const Json& row : rows.as_array()) col_width = std::max<std::size_t>(col_width, static_cast<std::size_t>(std::max(0, visible_width(js_string(get(row, "label"))))));
  for (const Json& extra : extras.as_array()) col_width = std::max<std::size_t>(col_width, static_cast<std::size_t>(std::max(0, visible_width(js_string(get(extra, "label"))))));
  Json::Array out;
  for (const Json& row : rows.as_array()) {
    if (row.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'label')"));
    const std::string label = js_string(get(row, "label"));
    const int width = visible_width(label);
    const std::size_t pad = (col_width > static_cast<std::size_t>(width) ? col_width - static_cast<std::size_t>(width) : 0) + 2;
    const bool live = truthy(get(row, "live"));
    out.push_back(Json::object({{"text", Json::string(label + std::string(pad, ' ') + js_string(get(row, "value")) + (live ? "" : "  (next launch)"))}}));
  }
  for (const Json& extra : extras.as_array()) {
    if (extra.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'label')"));
    const std::string label = js_string(get(extra, "label"));
    const int width = visible_width(label);
    const std::size_t pad = (col_width > static_cast<std::size_t>(width) ? col_width - static_cast<std::size_t>(width) : 0) + 2;
    Json::Object row;
    row.emplace_back("text", Json::string(label + std::string(pad, ' ') + js_string(get(extra, "value"))));
    const Json* tone = get(extra, "tone");
    if (tone != nullptr) row.emplace_back("tone", *tone);
    out.push_back(Json::object(std::move(row)));
  }
  return Json::array(std::move(out));
}

[[nodiscard]] cppan::Result<cppan::Json> writeTuiSettings(std::string_view file, const cppan::Json& patch) {
  Json::Object next;
  {
    std::ifstream input(std::string(file), std::ios::binary);
    if (input) {
      std::ostringstream buffer;
      buffer << input.rdbuf();
      try {
        const Json parsed = cppan::parse(buffer.str());
        if (parsed.is_object()) {
          for (const auto& [key, value] : parsed.as_object()) next.emplace_back(key, value);
        }
      } catch (...) {
      }
    }
  }
  if (patch.is_object()) {
    for (const auto& [key, value] : patch.as_object()) {
      bool replaced = false;
      for (auto& entry : next) {
        if (entry.first == key) { entry.second = value; replaced = true; break; }
      }
      if (!replaced) next.emplace_back(key, value);
    }
  }
  try {
    write_atomic(std::string(file), cppan::dump(Json::object(std::move(next)), true) + "\n");
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
  return Json::object({{"$opaque", Json::string("undefined")}});
}

[[nodiscard]] bool is_undefined_marker(const cppan::Json& value) {
  if (!value.is_object() || value.as_object().size() != 1) return false;
  const cppan::Json* marker = value.find("$opaque");
  return marker != nullptr && marker->is_string() && marker->as_string() == "undefined";
}
[[nodiscard]] std::string_view settingsFilePathFast(std::string_view home) {
  if (home.empty()) return ".dsh-pi/settings.json";
  static thread_local std::string storage;
  const cppan::Result<std::string> built = settingsFilePath(home);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] const cppan::Json* readTuiSettingsFast(std::string_view file) {
  static thread_local cppan::Json storage;
  if (file.empty()) {
    static const cppan::Json value = cppan::Json::object();
    return &value;
  }
  const cppan::Result<cppan::Json> built = readTuiSettings(file);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* mergeTuiSettingsFast(const cppan::Json& config, const cppan::Json& settings) {
  if (settings.is_object() && settings.as_object().empty() && config.is_object()) return &config;
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = mergeTuiSettings(config, settings);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* toggleSettingFast(const cppan::Json& snapshot, const cppan::Json& key) {
  if (!key.is_string()) return nullptr;
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = toggleSetting(snapshot, key);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return is_undefined_marker(storage) ? nullptr : &storage;
}
[[nodiscard]] const cppan::Json* settingsSnapshotFast(const cppan::Json& config) {
  if (config.is_object() && config.as_object().empty()) {
    static const cppan::Json value = []() {
      const cppan::Result<cppan::Json> built = settingsSnapshot(cppan::Json::object());
      return built.has_value() ? *built : cppan::Json::object();
    }();
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = settingsSnapshot(config);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* settingsRowsFast(const cppan::Json& snapshot) {
  static thread_local cppan::Json storage;
  static thread_local bool cached = false;
  static thread_local bool cached_bools[8] = {};
  static thread_local std::string cached_lang, cached_palette, cached_notify, cached_activity;
  if (snapshot.is_object()) {
    const Json* lang = snapshot.find("lang");
    const Json* palette = snapshot.find("palette");
    const Json* notify = snapshot.find("notify");
    const Json* activity = snapshot.find("activity");
    if (lang != nullptr && lang->is_string() && (lang->as_string() == "en" || lang->as_string() == "zh") &&
        palette != nullptr && palette->is_string() && notify != nullptr && notify->is_string() &&
        activity != nullptr && activity->is_string()) {
      bool bools[8] = {};
      const char* keys[8] = {"fullscreen", "fullscreenExitTranscript", "showReasoning", "showHardwareCursor",
                             "vim", "promptPrediction", "autoPreview", "mouseTracking"};
      for (int i = 0; i < 8; ++i) bools[i] = truthy(get(snapshot, keys[i]));
      if (cached && cached_lang == lang->as_string() && cached_palette == palette->as_string() &&
          cached_notify == notify->as_string() && cached_activity == activity->as_string() &&
          std::equal(bools, bools + 8, cached_bools)) {
        return &storage;
      }
      const cppan::Result<cppan::Json> built = settingsRows(snapshot);
      if (!built.has_value()) throw built.error();
      storage = *built;
      cached = true;
      std::copy(bools, bools + 8, cached_bools);
      cached_lang = lang->as_string(); cached_palette = palette->as_string();
      cached_notify = notify->as_string(); cached_activity = activity->as_string();
      return &storage;
    }
  }
  const cppan::Result<cppan::Json> built = settingsRows(snapshot);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* formatSettingsPanelRowsFast(const cppan::Json& rows, const cppan::Json& extras) {
  if (rows.is_array() && rows.as_array().empty() && extras.is_array() && extras.as_array().empty()) {
    static const cppan::Json value = cppan::Json::array();
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = formatSettingsPanelRows(rows, extras);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* writeTuiSettingsFast(std::string_view file, const cppan::Json& patch) {
  static thread_local cppan::Json storage;
  storage = opaque_undefined();
  Json::Object next;
  std::ifstream input(std::string(file), std::ios::binary);
  if (input) {
    std::ostringstream buffer;
    buffer << input.rdbuf();
    try {
      const cppan::Json parsed = cppan::parse(buffer.str());
      if (parsed.is_object()) for (const auto& [key, value] : parsed.as_object()) next.emplace_back(key, value);
    } catch (...) {}
  }
  if (patch.is_object()) {
    for (const auto& [key, value] : patch.as_object()) {
      bool replaced = false;
      for (auto& entry : next) if (entry.first == key) { entry.second = value; replaced = true; break; }
      if (!replaced) next.emplace_back(key, value);
    }
  }
  const std::string content = cppan::dump(cppan::Json::object(std::move(next)), true) + "\n";
  const std::filesystem::path target(file);
  if (!target.parent_path().empty()) {
    std::error_code ec;
    std::filesystem::create_directories(target.parent_path(), ec);
  }
  std::ofstream output(target, std::ios::binary | std::ios::trunc);
  if (output) output.write(content.data(), static_cast<std::streamsize>(content.size()));
  return &storage;
}
}  // namespace settings_file
