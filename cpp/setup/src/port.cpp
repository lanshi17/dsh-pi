// Port of src.terminal.chat.host.setup (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdio>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include <cstdint>
#include <cstring>
#include <functional>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module setup;
namespace setup {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string message) { return cppan::PortError{"TypeError", std::move(message)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] bool truthy(const Json* value) {
  if (value == nullptr) return false;
  if (value->is_null()) return false;
  if (value->is_bool()) return value->as_bool();
  if (value->is_number()) return value->as_number() != 0.0 && !std::isnan(value->as_number());
  if (value->is_string()) return !value->as_string().empty();
  return true;
}
[[nodiscard]] std::string number_text(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value < 0 ? "-Infinity" : "Infinity";
  if (value == 0.0) return "0";
  if (std::floor(value) == value && std::fabs(value) < 1e21) {
    char buffer[64];
    std::snprintf(buffer, sizeof(buffer), "%.0f", value);
    return buffer;
  }
  char buffer[64];
  std::snprintf(buffer, sizeof(buffer), "%.15g", value);
  return buffer;
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_string()) return value->as_string();
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_number()) return number_text(value->as_number());
  if (value->is_array()) {
    std::string joined;
    bool first = true;
    for (const Json& item : value->as_array()) {
      if (!first) joined += ",";
      first = false;
      joined += js_string(&item);
    }
    return joined;
  }
  return "[object Object]";
}
struct Field {
  std::string label;
  std::string value;
  std::optional<std::string> tone;
};
[[nodiscard]] Json make_row(const std::string& text, const std::optional<std::string>& tone) {
  return Json::object({{"text", Json::string(text)},
                       {"tone", tone ? Json::string(*tone) : opaque_undefined()},
                       {"selectable", Json::boolean(false)}});
}
[[nodiscard]] Json header_row(const std::string& text) {
  return Json::object({{"text", Json::string(text)},
                       {"bold", Json::boolean(true)},
                       {"selectable", Json::boolean(false)}});
}
[[nodiscard]] Json blank_row() {
  return Json::object({{"text", Json::string("")},
                       {"selectable", Json::boolean(false)}});
}
[[nodiscard]] Json hint_row(const std::string& text) {
  return Json::object({{"text", Json::string("  " + text)},
                       {"tone", Json::string("dim")},
                       {"selectable", Json::boolean(false)}});
}
[[nodiscard]] std::string join_values(const Json::Array& items) {
  std::string joined;
  bool first = true;
  for (const Json& item : items) {
    if (!first) joined += ", ";
    first = false;
    joined += js_string(&item);
  }
  return joined;
}
[[nodiscard]] bool includes_value(const Json& providers, const Json* provider) {
  const std::string needle = js_string(provider);
  for (const Json& item : providers.as_array()) {
    if (item.is_string() && item.as_string() == needle) return true;
    if (item.is_number() && provider != nullptr && provider->is_number() && item.as_number() == provider->as_number()) return true;
  }
  return false;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> setupRows(const cppan::Json& facts, const cppan::Json& includeTitle) {
  if (facts.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'model')"));
  }
  const Json* model = facts.find("model");
  const Json* providers = facts.find("providers");
  bool route_ready = false;
  if (model != nullptr) {
    if (providers == nullptr) {
      return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'includes')"));
    }
    if (providers->is_null()) {
      return cppan::unexpected(type_error("Cannot read properties of null (reading 'includes')"));
    }
    if (!providers->is_array()) {
      return cppan::unexpected(type_error("facts.providers.includes is not a function"));
    }
    if (model->is_null()) {
      return cppan::unexpected(type_error("Cannot read properties of null (reading 'provider')"));
    }
    route_ready = includes_value(*providers, model->find("provider"));
  }
  if (providers == nullptr) {
    return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'length')"));
  }
  if (providers->is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
  }
  if (!providers->is_array()) {
    return cppan::unexpected(type_error("facts.providers.join is not a function"));
  }

  const std::string title = "Setup";
  const std::string next_steps = "Next steps";
  const std::string unknown = "unknown";
  const std::string on = "on";
  const std::string off = "off";

  std::vector<Field> fields;
  std::vector<std::string> hints;

  const Json::Array& provider_items = providers->as_array();
  {
    Field field;
    field.label = "Providers";
    field.value = provider_items.empty()
      ? "none registered"
      : number_text(static_cast<double>(provider_items.size())) + " registered · " + join_values(provider_items);
    field.tone = provider_items.empty() ? std::optional<std::string>("warning") : std::optional<std::string>("success");
    fields.push_back(std::move(field));
  }
  if (provider_items.empty()) hints.emplace_back("Add a provider route to the profile patch (see docs/ARCHITECTURE.md).");

  {
    Field field;
    field.label = "Model";
    if (model == nullptr) {
      field.value = "no route selected";
    } else {
      const Json* provider = model->find("provider");
      const Json* name = model->find("model");
      field.value = js_string(provider) + "/" + js_string(name);
      const Json* effort = model->find("effort");
      if (effort != nullptr) field.value += " · effort " + js_string(effort);
    }
    field.tone = route_ready ? std::optional<std::string>("success") : std::optional<std::string>("warning");
    fields.push_back(std::move(field));
    if (model == nullptr) hints.emplace_back("Use /model to pick a provider and model.");
    else if (!route_ready) {
      hints.emplace_back("The route \"" + js_string(model->find("provider")) + "\" is not registered; pick another with /model.");
    }
  }

  {
    Field field;
    field.label = "Workspace";
    field.value = js_string(facts.find("workspace"));
    field.tone = std::nullopt;
    fields.push_back(std::move(field));
  }
  {
    const Json* branch = facts.find("branch");
    Field field;
    field.label = "Branch";
    field.value = (branch == nullptr || branch->is_null()) ? "not a git repository" : js_string(branch);
    field.tone = branch == nullptr ? std::optional<std::string>("dim") : std::nullopt;
    fields.push_back(std::move(field));
  }
  {
    const Json* sandbox = facts.find("sandbox");
    Field field;
    field.label = "Sandbox";
    field.tone = sandbox == nullptr ? std::optional<std::string>("dim") : std::nullopt;
    if (sandbox == nullptr) {
      field.value = "no sandbox policy mounted";
    } else {
      if (sandbox->is_null()) {
        return cppan::unexpected(type_error("Cannot read properties of null (reading 'mode')"));
      }
      const Json* mode = sandbox->find("mode");
      const Json* root = sandbox->find("root");
      const std::string mode_text = (mode == nullptr || mode->is_null()) ? unknown : js_string(mode);
      const std::string root_text = (root == nullptr || root->is_null()) ? js_string(facts.find("workspace")) : js_string(root);
      field.value = mode_text + " · root " + root_text;
      const Json* extras = sandbox->find("extras");
      if (extras != nullptr) {
        if (extras->is_null()) {
          return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
        }
        if (extras->is_array() && !extras->as_array().empty()) {
          field.value += " · extra " + join_values(extras->as_array());
        }
      }
    }
    fields.push_back(std::move(field));
  }
  {
    const Json* editor = facts.find("editor");
    Field field;
    field.label = "Editor";
    if (editor == nullptr) {
      field.value = "no $VISUAL/$EDITOR";
      field.tone = "warning";
      hints.emplace_back("Set $VISUAL or $EDITOR to use /local.");
    } else {
      if (editor->is_null()) {
        return cppan::unexpected(type_error("Cannot read properties of null (reading 'command')"));
      }
      field.value = js_string(editor->find("command"));
      const Json* args = editor->find("args");
      if (args != nullptr) {
        if (args->is_null()) {
          return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
        }
        if (args->is_array() && !args->as_array().empty()) {
          for (const Json& arg : args->as_array()) {
            field.value += " ";
            field.value += js_string(&arg);
          }
        }
      }
      field.tone = "success";
    }
    fields.push_back(std::move(field));
  }
  const Json* terminal = facts.find("terminal");
  if (terminal == nullptr) {
    return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'trueColor')"));
  }
  if (terminal->is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'trueColor')"));
  }
  {
    Field field;
    field.label = "Color";
    field.value = truthy(terminal->find("trueColor")) ? "truecolor" : "256-color";
    field.tone = truthy(terminal->find("trueColor")) ? std::optional<std::string>("success") : std::optional<std::string>("dim");
    fields.push_back(std::move(field));
  }
  {
    Field field;
    field.label = "Hyperlinks";
    field.value = truthy(terminal->find("hyperlinks")) ? on : off;
    field.tone = truthy(terminal->find("hyperlinks")) ? std::optional<std::string>("success") : std::optional<std::string>("dim");
    fields.push_back(std::move(field));
  }
  {
    const Json* images = terminal->find("images");
    const bool images_none = images != nullptr && images->is_string() && images->as_string() == "none";
    Field field;
    field.label = "Images";
    field.value = images_none ? "none" : js_string(images);
    field.tone = images_none ? std::optional<std::string>("dim") : std::optional<std::string>("success");
    fields.push_back(std::move(field));
  }
  {
    const Json* commands = facts.find("commands");
    Field field;
    field.label = "Commands";
    field.value = commands == nullptr ? unknown : js_string(commands) + " registered";
    field.tone = "dim";
    fields.push_back(std::move(field));
  }
  {
    const Json* skills = facts.find("skills");
    Field field;
    field.label = "Skills";
    field.value = skills == nullptr ? unknown : js_string(skills) + " available";
    field.tone = "dim";
    fields.push_back(std::move(field));
  }
  {
    const bool mounted = truthy(facts.find("sessionStore"));
    Field field;
    field.label = "Sessions";
    field.value = mounted ? "session store mounted" : "no session store";
    field.tone = mounted ? std::optional<std::string>("success") : std::optional<std::string>("warning");
    fields.push_back(std::move(field));
    if (!mounted) hints.emplace_back("Resume and listing need the host session-query service.");
  }
  {
    const bool active = truthy(facts.find("planMode"));
    Field field;
    field.label = "Plan mode";
    field.value = active ? on : off;
    field.tone = active ? std::optional<std::string>("accent") : std::optional<std::string>("dim");
    fields.push_back(std::move(field));
  }
  {
    Field field;
    field.label = "Version";
    field.value = js_string(facts.find("version"));
    field.tone = "dim";
    fields.push_back(std::move(field));
  }

  std::size_t width = 0;
  for (const Field& field : fields) width = std::max(width, field.label.size());
  Json::Array rows;
  if (truthy(&includeTitle)) {
    rows.push_back(header_row(title));
    rows.push_back(blank_row());
  }
  for (const Field& field : fields) {
    const std::size_t pad = (width > field.label.size() ? width - field.label.size() : 0) + 2;
    rows.push_back(make_row(field.label + std::string(pad, ' ') + field.value, field.tone));
  }
  if (!hints.empty()) {
    rows.push_back(blank_row());
    rows.push_back(header_row(next_steps));
    for (const std::string& text : hints) rows.push_back(hint_row(text));
  }
  return Json::array(std::move(rows));
}
void hash_json_value(const cppan::Json& value, std::uint64_t& hash) {
  auto mix = [&](std::uint64_t part) { hash ^= part + 0x9e3779b97f4a7c15ULL + (hash << 6) + (hash >> 2); };
  mix(static_cast<std::uint64_t>(value.kind()));
  if (value.is_null()) return;
  if (value.is_bool()) { mix(value.as_bool() ? 1ULL : 0ULL); return; }
  if (value.is_number()) { const double number = value.as_number(); std::uint64_t bits = 0; std::memcpy(&bits, &number, sizeof(bits)); mix(bits); return; }
  if (value.is_string()) { mix(std::hash<std::string_view>{}(value.as_string())); return; }
  if (value.is_array()) { mix(value.as_array().size()); for (const cppan::Json& item : value.as_array()) hash_json_value(item, hash); return; }
  if (value.is_object()) { mix(value.as_object().size()); for (const auto& [key, item] : value.as_object()) { mix(std::hash<std::string_view>{}(key)); hash_json_value(item, hash); } }
}
[[nodiscard]] const cppan::Json* setupRowsFast(const cppan::Json& facts, const cppan::Json& includeTitle) {
  static thread_local cppan::Json storage;
  static thread_local std::uint64_t cached_hash = 0;
  static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL;
  hash_json_value(facts, hash); hash_json_value(includeTitle, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = setupRows(facts, includeTitle);
  if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true;
  return &storage;
}
}  // namespace setup
