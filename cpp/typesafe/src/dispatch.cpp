// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import typesafe;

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
  registry.add("typesafeSettings", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("typesafeSettings", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "typesafeSettings", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "typesafeSettings", 1);
    return cppan::encode_result(typesafe::typesafeSettings(arg0, arg1));
  });

  registry.add("typesafeApiKey", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("typesafeApiKey", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "typesafeApiKey", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "typesafeApiKey", 1);
    return cppan::encode_result(typesafe::typesafeApiKey(arg0, arg1));
  });

  registry.add("readJudgment", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("readJudgment", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "readJudgment", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "readJudgment", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "readJudgment", 2);
    return cppan::encode_result(typesafe::readJudgment(arg0, arg1, arg2));
  });

}
