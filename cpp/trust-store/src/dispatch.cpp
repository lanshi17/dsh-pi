// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import trust_store;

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
  registry.add("sha256Text", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("sha256Text", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "sha256Text", 0);
    return cppan::encode_result(trust_store::sha256Text(arg0));
  });

  registry.add("readTrustFile", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("readTrustFile", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "readTrustFile", 0);
    return cppan::encode_result(trust_store::readTrustFile(arg0));
  });

  registry.add("writeTrustFile", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("writeTrustFile", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "writeTrustFile", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "writeTrustFile", 1);
    return cppan::encode_result(trust_store::writeTrustFile(arg0, arg1));
  });

}
