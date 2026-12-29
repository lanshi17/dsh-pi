// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import window;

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
  registry.add("lastSeq", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("lastSeq", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "lastSeq", 0);
    return cppan::encode_result(window::lastSeq(arg0));
  });

  registry.add("eventsAfterSeq", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("eventsAfterSeq", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "eventsAfterSeq", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "eventsAfterSeq", 1);
    return cppan::encode_result(window::eventsAfterSeq(arg0, arg1));
  });

}
