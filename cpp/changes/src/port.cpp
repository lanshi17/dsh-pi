// Port of src.terminal.chat.git.changes (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module changes;
namespace changes {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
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
struct FileGroup { std::string path; Json::Array hunks; };
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> chatChanges(std::string_view root, const cppan::Json& cards,
                                                     const cppan::Json& title) {
  if (!cards.is_array()) return cppan::unexpected(type_error("cards is not iterable"));
  std::vector<FileGroup> groups;
  for (const Json& card : cards.as_array()) {
    if (!card.is_object()) {
      return cppan::unexpected(type_error("Cannot read properties of null (reading 'appliedDiffs')"));
    }
    const Json* applied = card.find("appliedDiffs");
    if (applied == nullptr || !applied->is_array()) {
      return cppan::unexpected(type_error("card.appliedDiffs is not iterable"));
    }
    for (const Json& diff : applied->as_array()) {
      if (!diff.is_object()) {
        return cppan::unexpected(type_error("Cannot read properties of null (reading 'path')"));
      }
      const Json* path_field = diff.find("path");
      const std::string path = path_field != nullptr && path_field->is_string() ? path_field->as_string() : "";
      bool found = false;
      for (FileGroup& group : groups) {
        if (group.path == path) {
          group.hunks.push_back(js_numbers(diff));
          found = true;
          break;
        }
      }
      if (!found) {
        FileGroup group;
        group.path = path;
        group.hunks.push_back(js_numbers(diff));
        groups.push_back(std::move(group));
      }
    }
  }
  Json::Array files;
  for (const FileGroup& group : groups) {
    files.push_back(Json::object({{"path", Json::string(group.path)}, {"scope", Json::string("chat")},
                                   {"code", Json::string("±")}, {"hunks", Json::array(group.hunks)}}));
  }
  Json chosen_title = title.is_null() ? Json::string("Chat edits") : js_numbers(title);
  return Json::object({{"root", Json::string(std::string(root))}, {"files", Json::array(std::move(files))},
                       {"title", std::move(chosen_title)},
                       {"empty", Json::string("No completed file edits in this chat view.")}});
}
[[nodiscard]] ChatChangesFast chatChangesFast(std::string_view root, const cppan::Json& cards,
                                              const cppan::Json& title) {
  if (cards.is_array() && cards.as_array().empty() && title.is_null()) {
    static const cppan::Json empty_files = cppan::Json::array();
    return ChatChangesFast{root, &empty_files, nullptr, "No completed file edits in this chat view."};
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = chatChanges(root, cards, title);
  if (!built.has_value()) throw built.error();
  storage = *built;
  const cppan::Json* root_field = storage.is_object() ? storage.find("root") : nullptr;
  const cppan::Json* files = storage.is_object() ? storage.find("files") : nullptr;
  const cppan::Json* title_field = storage.is_object() ? storage.find("title") : nullptr;
  const cppan::Json* empty_field = storage.is_object() ? storage.find("empty") : nullptr;
  return ChatChangesFast{root_field != nullptr && root_field->is_string() ? std::string_view(root_field->as_string())
                                                                         : std::string_view{},
                          files, title_field,
                          empty_field != nullptr && empty_field->is_string()
                              ? empty_field->as_string().c_str() : ""};
}
}  // namespace changes
