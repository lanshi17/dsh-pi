// Port of src.terminal.core.config (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module config;
namespace config {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] std::optional<char32_t> next_cp(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2
                          : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) { ++index; return static_cast<char32_t>(first); }
  char32_t cp = length == 1 ? static_cast<char32_t>(first)
              : static_cast<char32_t>(first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t off = 0; off < length; ++off) {
    const unsigned char next = static_cast<unsigned char>(text[index + off]);
    if (off > 0 && (next & 0xC0) != 0x80) { ++index; return static_cast<char32_t>(first); }
    if (off > 0) cp = (cp << 6) | static_cast<char32_t>(next & 0x3F);
  }
  index += length;
  return cp;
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
[[nodiscard]] const Json* find_prop(const Json& object, const char* key) {
  return object.is_object() ? object.find(key) : nullptr;
}
[[nodiscard]] Json value_or_default(const Json& config, const char* key, Json fallback) {
  const Json* value = find_prop(config, key);
  if (value == nullptr || value->is_null()) return js_numbers(std::move(fallback));
  return js_numbers(*value);
}
[[nodiscard]] Json theme_value(const Json& config, const char* key, Json fallback) {
  const Json* theme = find_prop(config, "theme");
  if (theme != nullptr && theme->is_object()) {
    const Json* value = theme->find(key);
    if (value != nullptr && !value->is_null()) return js_numbers(*value);
  }
  return js_numbers(std::move(fallback));
}
[[nodiscard]] cppan::Result<Json> excluded_directories(const Json& config) {
  const Json* value = find_prop(config, "fileSearchExcludedDirectories");
  if (value == nullptr || value->is_null()) {
    return Json::array({Json::string(".git"), Json::string("node_modules")});
  }
  if (value->is_array()) {
    Json::Array out;
    for (const Json& item : value->as_array()) out.push_back(js_numbers(item));
    return Json::array(std::move(out));
  }
  if (value->is_string()) {
    Json::Array out;
    const std::string& text = value->as_string();
    std::size_t index = 0;
    while (index < text.size()) {
      const std::size_t begin = index;
      const auto cp = next_cp(text, index);
      if (!cp.has_value()) break;
      (void)cp;
      out.push_back(Json::string(text.substr(begin, index - begin)));
    }
    return Json::array(std::move(out));
  }
  return cppan::unexpected(type_error("((intermediate value) ?? DEFAULT_FILE_SEARCH_EXCLUDED_DIRECTORIES) is not iterable"));
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> resolveTuiConfig(const cppan::Json& config) {
  auto excluded_result = excluded_directories(config);
  if (!excluded_result.has_value()) return cppan::unexpected(excluded_result.error());
  Json excluded = std::move(*excluded_result);
  Json::Object out;
  out.reserve(48);
  out.emplace_back("showReasoning", value_or_default(config, "showReasoning", Json::boolean(true)));
  out.emplace_back("maxToolOutputLines", value_or_default(config, "maxToolOutputLines", Json::real(6.0)));
  out.emplace_back("maxDiffEditLength", value_or_default(config, "maxDiffEditLength", Json::real(1000.0)));
  out.emplace_back("maxQuestionOptions", value_or_default(config, "maxQuestionOptions", Json::real(8.0)));
  out.emplace_back("maxModelOptions", value_or_default(config, "maxModelOptions", Json::real(8.0)));
  out.emplace_back("maxResumeOptions", value_or_default(config, "maxResumeOptions", Json::real(8.0)));
  out.emplace_back("resumeScanConcurrency", value_or_default(config, "resumeScanConcurrency", Json::real(4.0)));
  out.emplace_back("questionDialogWidth", value_or_default(config, "questionDialogWidth", Json::real(200.0)));
  out.emplace_back("questionDialogMaxHeight", value_or_default(config, "questionDialogMaxHeight", Json::real(20.0)));
  out.emplace_back("modelDialogWidth", value_or_default(config, "modelDialogWidth", Json::real(110.0)));
  out.emplace_back("modelDialogMaxHeight", value_or_default(config, "modelDialogMaxHeight", Json::real(20.0)));
  out.emplace_back("detailsDialogWidth", value_or_default(config, "detailsDialogWidth", Json::real(72.0)));
  out.emplace_back("fileSearchMaxResults", value_or_default(config, "fileSearchMaxResults", Json::real(20.0)));
  out.emplace_back("fileSearchMaxEntries", value_or_default(config, "fileSearchMaxEntries", Json::real(10000.0)));
  out.emplace_back("fileSearchExcludedDirectories", std::move(excluded));
  out.emplace_back("showHardwareCursor", value_or_default(config, "showHardwareCursor", Json::boolean(false)));
  out.emplace_back("vim", value_or_default(config, "vim", Json::boolean(false)));
  out.emplace_back("promptPrediction", value_or_default(config, "promptPrediction", Json::boolean(true)));
  out.emplace_back("autoPreview", value_or_default(config, "autoPreview", Json::boolean(true)));
  out.emplace_back("notify", value_or_default(config, "notify", Json::string("off")));
  out.emplace_back("activity", value_or_default(config, "activity", Json::string("ohm")));
  out.emplace_back("fullscreen", value_or_default(config, "fullscreen", Json::boolean(false)));
  out.emplace_back("mouseTracking", value_or_default(config, "mouseTracking", Json::boolean(false)));
  out.emplace_back("fullscreenExitTranscript", value_or_default(config, "fullscreenExitTranscript", Json::boolean(true)));
  out.emplace_back("background", value_or_default(config, "background", Json::boolean(false)));
  out.emplace_back("doubleEnterMs", value_or_default(config, "doubleEnterMs", Json::real(350.0)));
  out.emplace_back("escRecallsQueue", value_or_default(config, "escRecallsQueue", Json::boolean(true)));
  out.emplace_back("pasteChars", value_or_default(config, "pasteChars", Json::real(1000.0)));
  out.emplace_back("pasteLines", value_or_default(config, "pasteLines", Json::real(10.0)));
  Json::Object theme;
  theme.reserve(8);
  theme.emplace_back("color", theme_value(config, "color", Json::boolean(true)));
  theme.emplace_back("palette", theme_value(config, "palette", Json::string("violet")));
  theme.emplace_back("truecolor", theme_value(config, "truecolor", Json::boolean(false)));
  theme.emplace_back("leftPrompt", theme_value(config, "leftPrompt", Json::string("${model}${cwd}${git/worktree}${token_meter/cache_hit_rate}${context}")));
  theme.emplace_back("rightPrompt", theme_value(config, "rightPrompt", Json::string("${queued}")));
  theme.emplace_back("inputPrompt", theme_value(config, "inputPrompt", Json::string("${symbol} ${indicator}")));
  theme.emplace_back("inputPlaceholder", theme_value(config, "inputPlaceholder", Json::string("press enter to steer and esc to cancel")));
  out.emplace_back("theme", Json::object(std::move(theme)));
  out.emplace_back("title", value_or_default(config, "title", Json::string("DeepSeek Harness")));
  return Json::object(std::move(out));
}
[[nodiscard]] const cppan::Json* resolveTuiConfigFast(const cppan::Json& config) {
  if (config.is_null()) {
    static const cppan::Json value = []() {
      const cppan::Result<cppan::Json> built = resolveTuiConfig(cppan::Json::null());
      return built.has_value() ? *built : cppan::Json::object();
    }();
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = resolveTuiConfig(config);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
}  // namespace config
