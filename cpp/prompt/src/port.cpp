// Port of src.terminal.core.prompt (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module prompt;
namespace prompt {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string message) { return cppan::PortError{"TypeError", std::move(message)}; }
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> parseTuiPromptTemplate(std::string_view template_text) {
  Json::Array tokens;
  std::size_t offset = 0;
  std::size_t search = 0;
  while (search < template_text.size()) {
    const std::size_t open = template_text.find("${", search);
    if (open == std::string_view::npos) break;
    const std::size_t close = template_text.find('}', open + 2);
    if (close == std::string_view::npos) break;
    if (open > offset) {
      tokens.push_back(Json::object({{"kind", Json::string("literal")},
                                     {"value", Json::string(std::string(template_text.substr(offset, open - offset)))}}));
    }
    tokens.push_back(Json::object({{"kind", Json::string("value")},
                                   {"name", Json::string(std::string(template_text.substr(open + 2, close - (open + 2))))}}));
    offset = close + 1;
    search = offset;
  }
  if (offset < template_text.size()) {
    tokens.push_back(Json::object({{"kind", Json::string("literal")},
                                   {"value", Json::string(std::string(template_text.substr(offset)))}}));
  }
  return Json::array(std::move(tokens));
}
[[nodiscard]] cppan::Result<std::string> renderTuiPromptTemplate(const cppan::Json& tokens, const cppan::Json& resolve) {
  if (!tokens.is_array()) return cppan::unexpected(type_error("tokens is not iterable"));
  std::string rendered;
  for (const Json& token : tokens.as_array()) {
    if (!token.is_object()) {
      return cppan::unexpected(type_error("Cannot read properties of null (reading 'kind')"));
    }
    const Json* kind = token.find("kind");
    if (kind != nullptr && kind->is_string() && kind->as_string() == "value") {
      (void)resolve;
      return cppan::unexpected(type_error("resolve is not a function"));
    }
    const Json* value = token.find("value");
    if (value != nullptr && value->is_string()) rendered += value->as_string();
  }
  return rendered;
}
}  // namespace prompt
