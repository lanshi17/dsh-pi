// Port of src.terminal.core.todo (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module todo;
namespace todo {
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
  index += length; return cp;
}
[[nodiscard]] bool has_content(std::string_view text) {
  std::size_t index = 0;
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) return true;
    if (!is_ws(*cp)) return true;
    index = next;
  }
  return false;
}
[[nodiscard]] const Json* field(const Json* value, std::string_view name) {
  return value != nullptr && value->is_object() ? value->find(name) : nullptr;
}
[[nodiscard]] Json opaque_undefined() {
  Json::Object object;
  object.emplace_back("$opaque", Json::string("undefined"));
  return Json::object(std::move(object));
}
[[nodiscard]] Json row(std::string text, const Json* tone, bool selectable) {
  Json::Object object;
  object.emplace_back("text", Json::string(std::move(text)));
  if (tone != nullptr) object.emplace_back("tone", *tone);
  object.emplace_back("selectable", Json::boolean(selectable));
  return Json::object(std::move(object));
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> latestTodos(const cppan::Json& events) {
  if (!events.is_array()) return cppan::unexpected(type_error("events is not iterable"));
  const auto& items = events.as_array();
  for (std::size_t index = items.size(); index > 0; --index) {
    const Json& event = items[index - 1];
    if (event.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'type')"));
    const Json* type = field(&event, "type");
    const std::string_view type_text = type != nullptr && type->is_string() ? type->as_string() : std::string_view{};
    if (type_text == "turn/start") return Json::array();
    if (type_text != "todo/write") continue;
    const Json* data = field(&event, "data");
    const Json* todos = field(data, "todos");
    if (todos == nullptr || !todos->is_array()) return Json::array();
    Json::Array result;
    for (const Json& entry : todos->as_array()) {
      if (!entry.is_object()) continue;
      const Json* content = field(&entry, "content");
      const Json* status = field(&entry, "status");
      if (content == nullptr || !content->is_string() || !has_content(content->as_string())) continue;
      if (status == nullptr || !status->is_string()) continue;
      const std::string_view value = status->as_string();
      if (value != "pending" && value != "in_progress" && value != "completed") continue;
      Json::Object item;
      item.emplace_back("content", *content);
      item.emplace_back("status", *status);
      result.push_back(Json::object(std::move(item)));
    }
    return Json::array(std::move(result));
  }
  return Json::array();
}
[[nodiscard]] cppan::Result<cppan::Json> todoRows(const cppan::Json& todos) {
  if (!todos.is_array()) return cppan::unexpected(type_error("todos is not iterable"));
  const auto& list = todos.as_array();
  std::size_t in_progress = 0, completed = 0;
  for (const Json& todo : list) {
    if (!todo.is_object()) continue;
    const Json* status = field(&todo, "status");
    if (status == nullptr || !status->is_string()) continue;
    if (status->as_string() == "in_progress") ++in_progress;
    else if (status->as_string() == "completed") ++completed;
  }
  std::vector<Json> rows;
  const Json dim = Json::string("dim");
  const Json accent = Json::string("accent");
  rows.push_back(row(std::to_string(completed) + "/" + std::to_string(list.size()) + " done · " +
                         std::to_string(in_progress) + " in progress", &dim, false));
  if (list.empty()) {
    rows.push_back(row("", nullptr, false));
    rows.push_back(row("No todos yet.", &dim, false));
    return Json::array(std::move(rows));
  }
  rows.push_back(row("", nullptr, false));
  for (const Json& todo : list) {
    const Json* status = field(&todo, "status");
    const std::string value = status != nullptr && status->is_string() ? status->as_string() : "";
    const Json* content = field(&todo, "content");
    const std::string content_text = content != nullptr && content->is_string() ? content->as_string() : "undefined";
    const std::string glyph = value == "completed" ? "●" : value == "in_progress" ? "◐" : "○";
    if (value == "completed") rows.push_back(row(glyph + " " + content_text, &dim, false));
    else if (value == "in_progress") rows.push_back(row(glyph + " " + content_text, &accent, false));
    else {
      const Json undefined = opaque_undefined();
      rows.push_back(row(glyph + " " + content_text, &undefined, false));
    }
  }
  return Json::array(std::move(rows));
}
[[nodiscard]] const cppan::Json& empty_todo_array() {
  static const cppan::Json value = cppan::Json::array();
  return value;
}
[[nodiscard]] const cppan::Json* latestTodosFast(const cppan::Json& events) {
  if (!events.is_array()) throw type_error("events is not iterable");
  if (events.as_array().empty()) return &empty_todo_array();
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = latestTodos(events);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* todoRowsFast(const cppan::Json& todos) {
  if (!todos.is_array()) throw type_error("todos is not iterable");
  if (todos.as_array().empty()) {
    static const cppan::Json value = []() {
      const cppan::Result<cppan::Json> built = todoRows(cppan::Json::array());
      return built.has_value() ? *built : cppan::Json::array();
    }();
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = todoRows(todos);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
}  // namespace todo
