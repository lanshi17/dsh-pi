// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import usage;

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
  registry.add("usageCount", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("usageCount", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "usageCount", 0);
    return cppan::encode_result(usage::usageCount(arg0));
  });

  registry.add("usageSection", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("usageSection", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "usageSection", 0);
    return cppan::encode_result(usage::usageSection(arg0));
  });

  registry.add("parseServerToolUse", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("parseServerToolUse", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "parseServerToolUse", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "parseServerToolUse", 1);
    return cppan::encode_result(usage::parseServerToolUse(arg0, arg1));
  });

}
