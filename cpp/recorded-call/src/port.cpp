// Port of src.shared.contracts.recorded-call (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module recorded_call;
namespace recorded_call {
namespace {
using cppan::Json;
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
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> recordedCall(const cppan::Json& call) {
  if (call.is_null()) {
    return cppan::unexpected(
        cppan::PortError{"TypeError", "Cannot read properties of null (reading 'name')"});
  }
  if (!call.is_object()) return js_numbers(call);
  const cppan::Json* name = call.find("name");
  std::string_view replacement;
  if (name != nullptr && name->is_string()) {
    const std::string_view value = name->as_string();
    if (value == "pi_decide") replacement = "dsh_decide";
    else if (value == "pi_dispatch") replacement = "dsh_dispatch";
    else if (value == "pi_assess") replacement = "dsh_assess";
    else if (value == "pi_rule") replacement = "dsh_rule";
    else if (value == "pi_memory") replacement = "dsh_memory";
  }
  if (replacement.empty()) return js_numbers(call);
  cppan::Json::Object result;
  for (const auto& [key, value] : call.as_object()) {
    if (key == "name") result.emplace_back(key, cppan::Json::string(std::string(replacement)));
    else result.emplace_back(key, js_numbers(value));
  }
  return cppan::Json::object(std::move(result));
}
}  // namespace recorded_call
