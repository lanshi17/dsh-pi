// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import session_cwd;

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
  registry.add("sessionCwdOf", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("sessionCwdOf", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "sessionCwdOf", 0);
    return cppan::encode_result(session_cwd::sessionCwdOf(arg0));
  });

  registry.add("sessionCwd", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("sessionCwd", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "sessionCwd", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "sessionCwd", 1);
    return cppan::encode_result(session_cwd::sessionCwd(arg0, arg1));
  });

}
