// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import registry_state;

namespace {

template <typename... Args>
[[noreturn]] void bad_arity(const char* fn, std::size_t got, std::size_t lowest,
                            std::size_t highest) {
  std::string expected = std::to_string(lowest);
  if (highest != lowest) expected += " to " + std::to_string(highest);
  throw cppan::PortError{"TypeError", std::string(fn) + "() takes " + expected +
                                            " arguments (" + std::to_string(got) + " given)"};
}

}  // namespace

void cppan_register(cppan::Registry& registry) {
  registry.add("setContributionState", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("setContributionState", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "setContributionState", 0);
    return cppan::encode_result(registry_state::setContributionState(arg0));
  });

  registry.add("contributionState", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (!args.empty()) bad_arity("contributionState", args.size(), 0, 0);
    return cppan::encode_result(registry_state::contributionState());
  });

  registry.add("resetContributionState", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (!args.empty()) bad_arity("resetContributionState", args.size(), 0, 0);
    return cppan::encode_result(registry_state::resetContributionState());
  });

}
