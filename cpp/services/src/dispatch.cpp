// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import services;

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
  registry.add("getService", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("getService", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "getService", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "getService", 1);
    return cppan::encode_result(services::getService(arg0, arg1));
  });

  registry.add("whenService", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("whenService", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "whenService", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "whenService", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "whenService", 2);
    return cppan::encode_result(services::whenService(arg0, arg1, arg2));
  });

}
