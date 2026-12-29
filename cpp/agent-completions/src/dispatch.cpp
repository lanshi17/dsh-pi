// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import agent_completions;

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
  registry.add("subagentTargetCompletions", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("subagentTargetCompletions", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "subagentTargetCompletions", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "subagentTargetCompletions", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "subagentTargetCompletions", 2);
    return cppan::encode_result(agent_completions::subagentTargetCompletions(arg0, arg1, arg2));
  });

}
