// Port of src.terminal.core.plan-mode (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module plan_mode;
namespace plan_mode {
[[nodiscard]] cppan::Result<bool> planModeActive(const cppan::Json& events) {
  if (!events.is_array()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "events is not iterable"});
  }
  const auto& items = events.as_array();
  for (std::size_t index = items.size(); index > 0; --index) {
    const cppan::Json& event = items[index - 1];
    if (event.is_null()) {
      return cppan::unexpected(
          cppan::PortError{"TypeError", "Cannot read properties of null (reading 'type')"});
    }
    if (!event.is_object()) continue;
    const cppan::Json* type = event.find("type");
    if (type == nullptr || !type->is_string() || type->as_string() != "plan/mode") continue;
    const cppan::Json* data = event.find("data");
    if (data == nullptr || !data->is_object()) return false;
    const cppan::Json* active = data->find("active");
    return active != nullptr && active->is_bool() && active->as_bool();
  }
  return false;
}
}  // namespace plan_mode
