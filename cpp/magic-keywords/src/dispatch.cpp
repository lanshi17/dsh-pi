// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import magic_keywords;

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
  registry.add("maskNonProse", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("maskNonProse", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "maskNonProse", 0);
    return cppan::encode_result(magic_keywords::maskNonProse(arg0));
  });

  registry.add("detectMagicKeywords", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("detectMagicKeywords", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "detectMagicKeywords", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "detectMagicKeywords", 1);
    return cppan::encode_result(magic_keywords::detectMagicKeywords(arg0, arg1));
  });

  registry.add("keywordAvailability", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("keywordAvailability", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "keywordAvailability", 0);
    return cppan::encode_result(magic_keywords::keywordAvailability(arg0));
  });

}
