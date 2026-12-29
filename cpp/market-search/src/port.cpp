// Port of src.terminal.chat.marketplace.market-search (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module market_search;
namespace market_search {
namespace {
using cppan::Json;
[[nodiscard]] const Json* field(const Json* value, std::string_view name) {
  return value != nullptr && value->is_object() ? value->find(name) : nullptr;
}
[[nodiscard]] std::string text_of(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_string()) return value->as_string();
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_integer()) return std::to_string(value->as_int());
  return "[object Object]";
}
[[nodiscard]] Json row(std::string text, bool bold, const char* tone, bool selectable) {
  Json::Object object;
  object.emplace_back("text", Json::string(std::move(text)));
  if (bold) object.emplace_back("bold", Json::boolean(true));
  if (tone != nullptr) object.emplace_back("tone", Json::string(tone));
  object.emplace_back("selectable", Json::boolean(selectable));
  return Json::object(std::move(object));
}
}  // namespace
[[nodiscard]] const cppan::Json& empty_array() {
  static const cppan::Json value = cppan::Json::array();
  return value;
}
[[nodiscard]] const cppan::Json* marketSearchRowsFast(const cppan::Json& results) {
  if (!results.is_array()) throw cppan::PortError{"TypeError", "results is not iterable"};
  if (results.as_array().empty()) return &empty_array();
  static thread_local cppan::Json storage;
  cppan::Json::Array rows;
  for (const cppan::Json& result : results.as_array()) {
    if (result.is_null()) throw cppan::PortError{"TypeError", "Cannot read properties of null (reading 'title')"};
    const cppan::Json* url = field(&result, "url");
    const cppan::Json* title = field(&result, "title");
    const std::string text = title == nullptr ? text_of(url) : text_of(title) + " · " + text_of(url);
    rows.push_back(row(text, true, nullptr, false));
    const cppan::Json* entries = field(&result, "entries");
    if (entries == nullptr || !entries->is_array()) throw cppan::PortError{"TypeError", "entries is not iterable"};
    if (entries->as_array().empty()) {
      rows.push_back(row("  no matches", false, "dim", false));
      continue;
    }
    for (const cppan::Json& entry : entries->as_array()) {
      if (entry.is_null()) throw cppan::PortError{"TypeError", "Cannot read properties of null (reading 'defaultVersion')"};
      const cppan::Json* version = field(&entry, "defaultVersion");
      const cppan::Json* installation = field(&entry, "installation");
      const cppan::Json* status = field(installation, "status");
      std::string line = "  " + text_of(field(&entry, "name"));
      if (version != nullptr) line += " " + text_of(version);
      if (status != nullptr && !(status->is_string() && status->as_string() == "not-installed")) {
        line += " · " + text_of(status);
      }
      rows.push_back(row(std::move(line), false, nullptr, false));
    }
    rows.push_back(row("", false, nullptr, false));
  }
  storage = cppan::Json::array(std::move(rows));
  return &storage;
}
[[nodiscard]] cppan::Result<cppan::Json> marketSearchRows(const cppan::Json& results) {
  try {
    return *marketSearchRowsFast(results);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace market_search
