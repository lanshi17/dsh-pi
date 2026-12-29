// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import recorder;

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
  registry.add("castHeader", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 5) bad_arity("castHeader", args.size(), 5, 5);
    const auto arg0 = cppan::decode<double>(args.at(0), "castHeader", 0);
    const auto arg1 = cppan::decode<double>(args.at(1), "castHeader", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "castHeader", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "castHeader", 3);
    const auto arg4 = cppan::decode<double>(args.at(4), "castHeader", 4);
    return cppan::encode_result(recorder::castHeader(arg0, arg1, arg2, arg3, arg4));
  });

  registry.add("castEvent", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("castEvent", args.size(), 2, 2);
    const auto arg0 = cppan::decode<double>(args.at(0), "castEvent", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "castEvent", 1);
    return cppan::encode_result(recorder::castEvent(arg0, arg1));
  });

}
