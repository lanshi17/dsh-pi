// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import stream;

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
  registry.add("parseRetryAfterMs", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseRetryAfterMs", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "parseRetryAfterMs", 0);
    return cppan::encode_result(stream::parseRetryAfterMs(arg0));
  });

  registry.add("classifyHttpFailure", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 4) bad_arity("classifyHttpFailure", args.size(), 4, 4);
    const auto arg0 = cppan::decode<double>(args.at(0), "classifyHttpFailure", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "classifyHttpFailure", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "classifyHttpFailure", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "classifyHttpFailure", 3);
    return cppan::encode_result(stream::classifyHttpFailure(arg0, arg1, arg2, arg3));
  });

  registry.add("classifyFailureDetail", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("classifyFailureDetail", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "classifyFailureDetail", 0);
    return cppan::encode_result(stream::classifyFailureDetail(arg0));
  });

  registry.add("classifyProviderFailure", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("classifyProviderFailure", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "classifyProviderFailure", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "classifyProviderFailure", 1);
    return cppan::encode_result(stream::classifyProviderFailure(arg0, arg1));
  });

}
