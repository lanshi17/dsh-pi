// Port of src.terminal.core.i18n (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <charconv>
#include <cmath>
#include <cstddef>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
#include "cppan/i18n_catalog.hpp"
module i18n;
namespace i18n {
namespace {
using cppan::Json;
Json current = Json::string("en");
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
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
[[nodiscard]] std::string js_number(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value < 0 ? "-Infinity" : "Infinity";
  if (value == 0.0) return "0";
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof(buffer), value);
  if (result.ec == std::errc()) return std::string(buffer, result.ptr);
  return "NaN";
}
[[nodiscard]] std::string js_string(const Json& value) {
  if (value.is_null()) return "null";
  if (value.is_bool()) return value.as_bool() ? "true" : "false";
  if (value.is_string()) return value.as_string();
  if (value.is_number()) return js_number(value.as_number());
  if (value.is_array()) {
    std::string out;
    for (std::size_t i = 0; i < value.as_array().size(); ++i) {
      if (i != 0) out.push_back(',');
      const Json& item = value.as_array()[i];
      if (item.is_null()) continue;
      out += js_string(item);
    }
    return out;
  }
  return "[object Object]";
}
[[nodiscard]] const char* active_locale() {
  const std::string key = js_string(current);
  if (key == "en") return "en";
  if (key == "zh") return "zh";
  return nullptr;
}
[[nodiscard]] const char* panel_name_en(std::string_view key) {
  if (key == "context") return "Context";
  if (key == "git") return "Git";
  if (key == "worktrees") return "Worktrees";
  if (key == "security") return "Security";
  if (key == "securityScans") return "Security scans";
  if (key == "timeline") return "Timeline";
  if (key == "sessionTree") return "Session tree";
  if (key == "localFiles") return "Local files";
  if (key == "theme") return "Theme";
  if (key == "marketplace") return "Marketplace";
  if (key == "piHub") return "DSH Hub";
  if (key == "piStats") return "DSH stats";
  if (key == "rewind") return "Rewind";
  if (key == "btw") return "btw";
  if (key == "providers") return "Providers";
  if (key == "mcp") return "MCP";
  if (key == "plugins") return "Plugins";
  if (key == "presets") return "Presets";
  if (key == "workspaces") return "Workspaces";
  if (key == "credentials") return "Credentials";
  if (key == "queue") return "Message queue";
  if (key == "jobs") return "Background jobs";
  if (key == "sessionStatus") return "Session status";
  if (key == "todo") return "Todo";
  if (key == "changelog") return "Changelog";
  if (key == "stats") return "Session stats";
  if (key == "tools") return "Tools";
  return nullptr;
}
[[nodiscard]] const char* panel_name_zh(std::string_view key) {
  if (key == "context") return "上下文";
  if (key == "git") return "Git";
  if (key == "worktrees") return "工作树";
  if (key == "security") return "安全检查";
  if (key == "securityScans") return "扫描记录";
  if (key == "timeline") return "时间线";
  if (key == "sessionTree") return "会话树";
  if (key == "localFiles") return "本地文件";
  if (key == "theme") return "主题";
  if (key == "marketplace") return "插件市场";
  if (key == "piHub") return "DSH Hub";
  if (key == "piStats") return "DSH 统计";
  if (key == "rewind") return "回退";
  if (key == "btw") return "旁问";
  if (key == "providers") return "供应商";
  if (key == "mcp") return "MCP";
  if (key == "plugins") return "插件";
  if (key == "presets") return "预设";
  if (key == "workspaces") return "工作区";
  if (key == "credentials") return "凭据";
  if (key == "queue") return "消息队列";
  if (key == "jobs") return "后台任务";
  if (key == "sessionStatus") return "会话状态";
  if (key == "todo") return "待办";
  if (key == "changelog") return "更新日志";
  if (key == "stats") return "会话统计";
  if (key == "tools") return "工具";
  return nullptr;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> isLocale(const cppan::Json& value) {
  return Json::boolean(value.is_string() && (value.as_string() == "en" || value.as_string() == "zh"));
}
[[nodiscard]] cppan::Result<cppan::Json> resolveLocale(const cppan::Json& stored) {
  if (stored.is_string() && (stored.as_string() == "en" || stored.as_string() == "zh")) {
    return Json::string(stored.as_string());
  }
  return Json::string("en");
}
[[nodiscard]] cppan::Result<cppan::Json> currentLocale() {
  return current;
}
[[nodiscard]] cppan::Result<cppan::Json> setLocale(const cppan::Json& locale) {
  current = js_numbers(locale);
  return opaque_undefined();
}
[[nodiscard]] cppan::Result<cppan::Json> panelName(const cppan::Json& key) {
  const char* locale = active_locale();
  if (locale == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'panels')"));
  const std::string name = js_string(key);
  const char* value = std::string_view(locale) == "zh" ? panel_name_zh(name) : panel_name_en(name);
  if (value == nullptr) return opaque_undefined();
  return Json::string(value);
}
[[nodiscard]] cppan::Result<std::string> sectionTitle(std::string_view title) {
  const char* locale = active_locale();
  if (locale == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'sections')"));
  if (std::string_view(locale) != "zh") return std::string(title);
  if (title == "Terminal") return "终端";
  if (title == "dsh-pi") return "dsh-pi";
  if (title == "Skills") return "技能";
  if (title == "Host") return "宿主";
  return std::string(title);
}

[[nodiscard]] cppan::Result<cppan::Json> messages() {
  const char* locale = active_locale();
  if (locale == nullptr) return opaque_undefined();
  try {
    return js_numbers(cppan::parse(std::string_view(locale) == "zh" ? i18n_catalog_zh : i18n_catalog_en));
  } catch (const cppan::JsonError& error) {
    return cppan::unexpected(type_error(error.what()));
  }
}

}  // namespace i18n
