// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import resources;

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
  registry.add("memoryAdmission", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("memoryAdmission", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "memoryAdmission", 0);
    return cppan::encode_result(resources::memoryAdmission(arg0));
  });

  registry.add("defaultIncrementMiB", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("defaultIncrementMiB", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "defaultIncrementMiB", 0);
    return cppan::encode_result(resources::defaultIncrementMiB(arg0));
  });

}
