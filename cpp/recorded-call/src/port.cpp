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
[[nodiscard]] RecordedCallFast recordedCallFast(const cppan::Json& call) {
  if (call.is_null()) throw cppan::PortError{"TypeError", "Cannot read properties of null (reading 'name')"};
  if (!call.is_object()) return RecordedCallFast{&call, nullptr};
  const cppan::Json* name = call.find("name");
  const char* replacement = nullptr;
  if (name != nullptr && name->is_string()) {
    const std::string_view value = name->as_string();
    if (value == "pi_decide") replacement = "dsh_decide";
    else if (value == "pi_dispatch") replacement = "dsh_dispatch";
    else if (value == "pi_assess") replacement = "dsh_assess";
    else if (value == "pi_rule") replacement = "dsh_rule";
    else if (value == "pi_memory") replacement = "dsh_memory";
  }
  return RecordedCallFast{&call, replacement};
}
[[nodiscard]] cppan::Result<cppan::Json> recordedCall(const cppan::Json& call) {
  try {
    const RecordedCallFast result = recordedCallFast(call);
    if (!call.is_object() || result.name == nullptr) return js_numbers(call);
    cppan::Json::Object out;
    for (const auto& [key, value] : call.as_object()) {
      if (key == "name") out.emplace_back(key, cppan::Json::string(result.name));
      else out.emplace_back(key, js_numbers(value));
    }
    return cppan::Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace recorded_call
