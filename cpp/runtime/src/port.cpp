// Port of src.orchestration.swarm.runtime (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <string>
#include <string_view>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module runtime;
namespace runtime {
[[nodiscard]] cppan::Result<std::string> taskLeaseId(std::string_view taskId) {
  return "swarm-task:" + std::string(taskId);
}
}  // namespace runtime
