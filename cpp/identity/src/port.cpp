// Port of src.terminal.app.identity (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <string_view>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module identity;
namespace identity {
[[nodiscard]] cppan::Result<bool> matchesConfiguredIdentity(std::string_view configured,
                                                           std::string_view agentId) {
  if (agentId == configured) return true;
  constexpr std::string_view suffix = "-session-";
  if (agentId.size() < suffix.size() || configured.size() > agentId.size() - suffix.size()) return false;
  return agentId.substr(0, configured.size()) == configured &&
         agentId.substr(configured.size(), suffix.size()) == suffix;
}
}  // namespace identity
