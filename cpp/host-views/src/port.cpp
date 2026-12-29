// Port of src.terminal.chat.settings.host-views (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module host_views;
namespace host_views {
namespace {
using cppan::Json;
[[nodiscard]] const Json* field(const Json* value, std::string_view name) {
  return value != nullptr && value->is_object() ? value->find(name) : nullptr;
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
[[nodiscard]] std::string number_text(double value) {
  if (std::trunc(value) == value && std::fabs(value) <= 9007199254740991.0) {
    return std::to_string(static_cast<std::int64_t>(value));
  }
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof buffer, value);
  return result.ec == std::errc{} ? std::string(buffer, result.ptr) : std::string("NaN");
}
[[nodiscard]] std::string text_of(const Json* value) {
  if (value == nullptr) return "undefined";
  switch (value->kind()) {
    case Json::Kind::Null: return "null";
    case Json::Kind::Bool: return value->as_bool() ? "true" : "false";
    case Json::Kind::Int: return std::to_string(value->as_int());
    case Json::Kind::Real: return number_text(value->as_real());
    case Json::Kind::String: return value->as_string();
    case Json::Kind::Array: {
      std::string out;
      for (const Json& item : value->as_array()) {
        if (!out.empty()) out += ",";
        if (!item.is_null()) out += text_of(&item);
      }
      return out;
    }
    case Json::Kind::Object: return "[object Object]";
  }
  return "undefined";
}
[[nodiscard]] Json row(std::string text, std::string_view tone, bool selectable) {
  Json::Object object;
  object.emplace_back("text", Json::string(std::move(text)));
  object.emplace_back("tone", Json::string(std::string(tone)));
  object.emplace_back("selectable", Json::boolean(selectable));
  return Json::object(std::move(object));
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
}  // namespace
[[nodiscard]] const cppan::Json& empty_array() {
  static const cppan::Json value = cppan::Json::array();
  return value;
}
[[nodiscard]] const cppan::Json* mcpRowsFast(const cppan::Json& servers) {
  if (!servers.is_array()) throw type_error("servers.map is not a function");
  if (servers.as_array().empty()) return &empty_array();
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> result = mcpRows(servers);
  if (!result.has_value()) throw result.error();
  storage = *result;
  return &storage;
}
[[nodiscard]] const cppan::Json* pluginRowsFast(const cppan::Json& entries) {
  if (!entries.is_array()) throw type_error("entries.map is not a function");
  if (entries.as_array().empty()) return &empty_array();
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> result = pluginRows(entries);
  if (!result.has_value()) throw result.error();
  storage = *result;
  return &storage;
}
[[nodiscard]] const cppan::Json* presetRowsFast(const cppan::Json& presets, const cppan::Json& current) {
  if (!presets.is_array()) throw type_error("presets.map is not a function");
  if (presets.as_array().empty()) return &empty_array();
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> result = presetRows(presets, current);
  if (!result.has_value()) throw result.error();
  storage = *result;
  return &storage;
}
[[nodiscard]] const cppan::Json* workspaceRowsFast(const cppan::Json& groups,
                                                  const cppan::Json& currentCwd) {
  if (!groups.is_array()) throw type_error("groups is not iterable");
  if (groups.as_array().empty()) return &empty_array();
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> result = workspaceRows(groups, currentCwd);
  if (!result.has_value()) throw result.error();
  storage = *result;
  return &storage;
}
[[nodiscard]] const std::vector<std::string>* directoryLinesFast(std::string_view cwd,
                                                                 const cppan::Json& scope) {
  if (scope.is_null()) throw type_error("Cannot read properties of null (reading 'mode')");
  static thread_local std::vector<std::string> storage;
  storage.clear();
  storage.push_back("Workspace  " + std::string(cwd));
  const cppan::Json* mode = field(&scope, "mode");
  if (mode != nullptr) storage.push_back("Mode       " + text_of(mode));
  const cppan::Json* root = field(&scope, "root");
  if (root != nullptr && text_of(root) != cwd) storage.push_back("Root       " + text_of(root));
  const cppan::Json* extras = field(&scope, "extras");
  std::string extra_text = "none";
  if (extras != nullptr) {
    if (!extras->is_array()) throw type_error("Cannot read properties of extras");
    if (!extras->as_array().empty()) {
      extra_text.clear();
      for (const cppan::Json& item : extras->as_array()) {
        if (!extra_text.empty()) extra_text += ", ";
        extra_text += text_of(&item);
      }
    }
  }
  storage.push_back("Extra      " + extra_text);
  return &storage;
}
[[nodiscard]] const std::vector<std::string>* terminalSetupLinesFast() {
  static const std::vector<std::string> value{
      "- TERM=xterm-256color (or a truecolor terminal); COLORTERM=truecolor for the brand gradient.",
      "- Drag to select and use your terminal’s copy shortcut. Use PgUp/PgDn to scroll the transcript.",
      "- In /settings, turn off Full screen for native scrollback or enable mouse capture for in-app drag selection and Ctrl+C copy. Restart to apply.",
      "- Clipboard writes for /copy: OSC 52 through the terminal, plus the first installed host writer (`wl-copy`, `xclip`, `xsel`, `gpaste-client`, `pbcopy`, `clip`). VTE terminals (GNOME Terminal, Terminator) ignore OSC 52 and rely on that writer.",
      "- A terminal with a hardware cursor; enable it with /settings → Hardware cursor (next launch).",
  };
  return &value;
}
[[nodiscard]] cppan::Result<cppan::Json> mcpRows(const cppan::Json& servers) {
  if (!servers.is_array()) return cppan::unexpected(type_error("servers.map is not a function"));
  Json::Array rows;
  for (const Json& server : servers.as_array()) {
    if (!server.is_object()) return cppan::unexpected(type_error("Cannot read properties of server"));
    const Json* status = field(&server, "status");
    if (status == nullptr || !status->is_object()) {
      return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'state')"));
    }
    const Json* state_value = field(status, "state");
    const std::string state = state_value == nullptr || state_value->is_null() ? "unknown" : text_of(state_value);
    const std::string_view tone = state == "failed" ? "error" : state == "connected" ? "success"
                                : state == "disabled" ? "dim" : "accent";
    std::string text = text_of(field(&server, "name")) + " · " + state;
    const Json* last_error = field(status, "lastError");
    if (state == "failed" && last_error != nullptr) text += " · " + text_of(last_error);
    if (!truthy(field(&server, "configured"))) text += " · retained (removed)";
    rows.push_back(row(std::move(text), tone, false));
  }
  return Json::array(std::move(rows));
}
[[nodiscard]] cppan::Result<cppan::Json> pluginRows(const cppan::Json& entries) {
  if (!entries.is_array()) return cppan::unexpected(type_error("entries.map is not a function"));
  Json::Array rows;
  for (const Json& entry : entries.as_array()) {
    if (!entry.is_object()) return cppan::unexpected(type_error("Cannot read properties of entry"));
    const bool enabled = truthy(field(&entry, "enabled"));
    const Json* phase = field(&entry, "fiberPhase");
    const Json* diagnostic = field(&entry, "diagnostic");
    std::string text = std::string(enabled ? "on  " : "off ") + text_of(field(&entry, "moduleName"));
    if (phase != nullptr) text += " · " + text_of(phase);
    if (diagnostic != nullptr) text += " · " + text_of(diagnostic);
    const std::string_view tone = diagnostic != nullptr ? "error" : enabled ? "dim" : "warning";
    rows.push_back(row(std::move(text), tone, false));
  }
  return Json::array(std::move(rows));
}
[[nodiscard]] cppan::Result<cppan::Json> presetRows(const cppan::Json& presets,
                                                     const cppan::Json& current) {
  if (!presets.is_array()) return cppan::unexpected(type_error("presets.map is not a function"));
  const std::optional<std::string> active = current.is_string() ? std::optional<std::string>(current.as_string())
                                                               : std::nullopt;
  Json::Array rows;
  for (const Json& preset : presets.as_array()) {
    if (!preset.is_object()) return cppan::unexpected(type_error("Cannot read properties of preset"));
    const std::string id = text_of(field(&preset, "id"));
    const bool is_current = active.has_value() && id == *active;
    const Json* name = field(&preset, "name");
    const Json* description = field(&preset, "description");
    const Json* broken = field(&preset, "broken");
    std::string text = std::string(is_current ? "●" : " ") + " " +
                       (name != nullptr && !name->is_null() ? text_of(name) : id);
    if (description != nullptr) text += " · " + text_of(description);
    if (broken != nullptr) text += " · broken: " + text_of(broken);
    const std::string_view tone = broken != nullptr ? "error" : is_current ? "accent" : "dim";
    rows.push_back(row(std::move(text), tone, false));
  }
  return Json::array(std::move(rows));
}
[[nodiscard]] cppan::Result<cppan::Json> workspaceRows(const cppan::Json& groups,
                                                       const cppan::Json& currentCwd) {
  if (!groups.is_array()) return cppan::unexpected(type_error("groups is not iterable"));
  const std::optional<std::string> current = currentCwd.is_string() ? std::optional<std::string>(currentCwd.as_string())
                                                                     : std::nullopt;
  struct Group {
    std::string cwd;
    double count;
    bool is_current;
  };
  std::vector<Group> sorted;
  for (const Json& group : groups.as_array()) {
    if (!group.is_object()) return cppan::unexpected(type_error("Cannot read properties of group"));
    const std::string cwd = text_of(field(&group, "cwd"));
    const Json* count_value = field(&group, "count");
    const double count = count_value != nullptr && count_value->is_number() ? count_value->as_number() : 0.0;
    sorted.push_back(Group{cwd, count, current.has_value() && cwd == *current});
  }
  std::stable_sort(sorted.begin(), sorted.end(), [](const Group& left, const Group& right) {
    if (left.is_current != right.is_current) return left.is_current;
    return left.count > right.count;
  });
  Json::Array rows;
  for (const Group& group : sorted) {
    std::string text = std::string(group.is_current ? "●" : " ") + " " + group.cwd + " · " +
                       number_text(group.count) + " session" + (group.count == 1.0 ? "" : "s");
    rows.push_back(row(std::move(text), group.is_current ? "accent" : "dim", false));
  }
  return Json::array(std::move(rows));
}
[[nodiscard]] cppan::Result<std::vector<std::string>> directoryLines(std::string_view cwd,
                                                                     const cppan::Json& scope) {
  try {
    return *directoryLinesFast(cwd, scope);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<std::vector<std::string>> terminalSetupLines() {
  return *terminalSetupLinesFast();
}
}  // namespace host_views
