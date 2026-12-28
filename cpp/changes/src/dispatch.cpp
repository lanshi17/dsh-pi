// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import changes;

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
  registry.add("chatChanges", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("chatChanges", args.size(), 3, 3);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "chatChanges", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "chatChanges", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "chatChanges", 2);
    return cppan::encode_result(changes::chatChanges(arg0, arg1, arg2));
  });

}
