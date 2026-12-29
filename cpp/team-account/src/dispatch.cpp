// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import team_account;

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
  registry.add("teamRows", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("teamRows", args.size(), 2, 2);
    const auto arg0 = cppan::decode<bool>(args.at(0), "teamRows", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "teamRows", 1);
    return cppan::encode_result(team_account::teamRows(arg0, arg1));
  });

  registry.add("balanceRows", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 4) bad_arity("balanceRows", args.size(), 4, 4);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "balanceRows", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "balanceRows", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "balanceRows", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "balanceRows", 3);
    return cppan::encode_result(team_account::balanceRows(arg0, arg1, arg2, arg3));
  });

}
